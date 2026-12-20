"""
conftest.py — Shared pytest fixtures for Hyperfocus backend tests.

Fixtures defined here are auto-discovered by pytest. Every test file in
the tests/ tree can use them without imports.

Strategy:
  - db_connection: a connection to the real Postgres test database
    (TEST_DATABASE_URL, see tests/pg.py). The schema is built once per run
    from the real migrations; every table is emptied before each test, so
    no test sees another's rows.
  - repo / service: the corresponding repository and service classes wired
    to the test database.
  - client: a FastAPI TestClient with the get_db dependency overridden to
    use the test database. Lets us hit real HTTP endpoints in tests.

Schema setup uses the real migration runner (app.migrations.run_migrations)
against real Postgres, so tests exercise the same SQL and dialect that
production runs. Drift between test fixture SQL and production schema is
impossible by construction.
"""

from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient

from app.database import Connection, get_db
from app.main import app
from app.models.user import UserResponse
from app.repositories.commitment_repository import CommitmentRepository
from app.repositories.user_repository import UserRepository
from app.services.commitment_service import CommitmentService
from app.services.jwt_service import issue_session_token
from tests import pg


@pytest.fixture(scope="session")
def _schema() -> None:
    """Build the test database schema from the real migrations, once per run."""
    pg.rebuild_schema()


@pytest.fixture
def db_connection(_schema: None) -> Generator[Connection, None, None]:
    """
    A connection to the (emptied) Postgres test database for one test.

    FastAPI's TestClient runs route handlers in a worker thread while this
    connection was opened in the pytest thread; psycopg connections are
    thread-safe, and the tests use it serially.

    Yields:
        An open dict-row connection with every app table empty.
        Rolled back and closed automatically when the test finishes.
    """
    conn = pg.connect()
    pg.truncate_all(conn)
    yield conn
    conn.rollback()
    conn.close()


@pytest.fixture
def repo(db_connection: Connection) -> CommitmentRepository:
    """A CommitmentRepository wired to the emptied test database."""
    return CommitmentRepository(db_connection)


@pytest.fixture
def service(repo: CommitmentRepository) -> CommitmentService:
    """A CommitmentService wired to the emptied test database."""
    return CommitmentService(repo)


@pytest.fixture
def test_user(db_connection: Connection) -> UserResponse:
    """
    A persisted user row. Use its `.id` to scope service/repository calls,
    or pair with `authed_client` for route tests.
    """
    return UserRepository(db_connection).create(
        google_id="g-test", email="test@example.com", name="Test User", picture=None
    )


@pytest.fixture
def authed_client(
    db_connection: Connection, test_user: UserResponse
) -> Generator[TestClient, None, None]:
    """
    A TestClient carrying a valid bearer token for `test_user`, so it can
    hit the auth-gated routes. Same get_db override as `client`.
    """

    def _override_get_db() -> Generator[Connection, None, None]:
        yield db_connection

    app.dependency_overrides[get_db] = _override_get_db
    client = TestClient(app)
    client.headers["Authorization"] = f"Bearer {issue_session_token(test_user.id)}"
    yield client
    app.dependency_overrides.clear()


@pytest.fixture
def client(db_connection: Connection) -> Generator[TestClient, None, None]:
    """
    FastAPI TestClient with get_db overridden to use the test database.

    Standard FastAPI testing pattern: app.dependency_overrides lets you
    substitute any Depends() function with a test version. We swap get_db
    so routes use the test database connection instead of the app's pool.
    """

    def _override_get_db() -> Generator[Connection, None, None]:
        yield db_connection

    app.dependency_overrides[get_db] = _override_get_db
    yield TestClient(app)
    # Cleanup: remove the override so it doesn't leak into other tests.
    app.dependency_overrides.clear()
