"""
test_follow_up_routes.py — Follow-ups over HTTP (ADR-0047): the day comes
from ?timezone=, finishing rolls the same row, and bad values are refused.
"""

from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

# Always a different local day from each other: 25 hours apart.
EAST, WEST = "Pacific/Kiritimati", "Pacific/Pago_Pago"


def _today(tz: str) -> date:
    return datetime.now(UTC).astimezone(ZoneInfo(tz)).date()


def _create(client: TestClient, tz: str, **fields: object) -> dict:
    body = {"text": "Follow up with Acme", "kind": "follow_up", "repeat_every_days": 4, **fields}
    response = client.post(f"/commitments?timezone={tz}", json=body)
    assert response.status_code == 201, response.text
    return response.json()


def test_the_users_timezone_decides_the_day(authed_client: TestClient) -> None:
    for tz in (EAST, WEST):
        created = _create(authed_client, tz)
        assert created["due_on"] == (_today(tz) + timedelta(days=4)).isoformat()
        assert created["due_at"] is None
        assert (created["kind"], created["recurrence"]) == ("follow_up", "every_n_days")


def test_finishing_rolls_the_same_row_forward(authed_client: TestClient) -> None:
    created = _create(authed_client, EAST, due_on="2026-01-05")
    done = authed_client.patch(
        f"/commitments/{created['id']}?timezone={EAST}", json={"status": "done"}
    ).json()
    assert (done["id"], done["status"], done["times_done"]) == (created["id"], "open", 1)
    assert done["due_on"] == (_today(EAST) + timedelta(days=4)).isoformat()
    listed = authed_client.get("/commitments").json()
    assert [c["id"] for c in listed] == [created["id"]]
    assert listed[0]["follow_up_questions"] == []


def test_undo_with_a_null_clears_the_day_it_was_done(authed_client: TestClient) -> None:
    created = _create(authed_client, EAST)
    url = f"/commitments/{created['id']}?timezone={EAST}"
    done = authed_client.patch(url, json={"status": "done"}).json()
    assert done["last_done_on"] == _today(EAST).isoformat()
    keys = ("due_on", "times_done", "last_done_on")
    undo = {"status": "open", **{key: created[key] for key in keys}}
    back = authed_client.patch(url, json=undo).json()
    assert [back[key] for key in keys] == [created["due_on"], 0, None]


def test_the_third_finish_returns_the_question(authed_client: TestClient) -> None:
    created = _create(authed_client, EAST)
    url = f"/commitments/{created['id']}?timezone={EAST}"
    for _ in range(2):
        authed_client.patch(url, json={"status": "done"})
    questions = authed_client.patch(url, json={"status": "done"}).json()["follow_up_questions"]
    assert questions[0]["kind"] == "no_reply"
    let_go = questions[0]["answers"][1]
    assert let_go == {"label": "Let it go", "changes": {"status": "abandoned"}}
    assert authed_client.patch(url, json=let_go["changes"]).json()["status"] == "abandoned"


def test_out_of_range_intervals_are_refused(authed_client: TestClient) -> None:
    created = _create(authed_client, EAST)
    for n in (1, 61):
        body = {"text": "x", "repeat_every_days": n}
        assert authed_client.post("/commitments", json=body).status_code == 422
        patched = authed_client.patch(
            f"/commitments/{created['id']}", json={"repeat_every_days": n}
        )
        assert patched.status_code == 422
