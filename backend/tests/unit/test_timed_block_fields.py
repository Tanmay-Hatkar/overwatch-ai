"""
test_timed_block_fields.py — Unit tests for the lenient parsing of the
LLM-emitted timed-block fields (ADR-0027).
"""

from datetime import UTC, datetime

import pytest

from app.services.timed_block_fields import parse_duration_minutes, parse_focus

DUE = datetime(2026, 5, 12, 14, 30, tzinfo=UTC)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (90, 90),
        ("90", 90),
        (90.0, 90),
        (1.5 * 60, 90),
        (1, 1),
        (1440, 1440),
    ],
)
def test_parse_duration_accepts_valid_lengths(raw: object, expected: int) -> None:
    """Whole or numeric-string minutes within one day are kept."""
    assert parse_duration_minutes(raw, DUE) == expected


@pytest.mark.parametrize(
    "raw",
    [
        None,
        "",
        0,
        -30,
        1441,
        "ninety",
        "90 minutes",
        [90],
        True,
        False,
        float("inf"),
        "Infinity",
        float("nan"),
    ],
)
def test_parse_duration_drops_absent_or_invalid_values(raw: object) -> None:
    """Missing, malformed, out-of-range, or boolean values become None."""
    assert parse_duration_minutes(raw, DUE) is None


def test_parse_duration_requires_a_start() -> None:
    """A block needs a start: with no due_at the length is dropped."""
    assert parse_duration_minutes(90, None) is None


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (True, True),
        (False, False),
        ("true", True),
        (" TRUE ", True),
        ("false", False),
        ("yes", False),
        (1, False),
        (None, False),
    ],
)
def test_parse_focus_only_counts_an_explicit_true(raw: object, expected: bool) -> None:
    """Guarding is opt-in: only an explicit true turns it on."""
    assert parse_focus(raw) is expected
