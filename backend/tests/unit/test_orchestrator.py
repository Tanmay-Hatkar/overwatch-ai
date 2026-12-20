"""
test_orchestrator.py — Unit tests for the LLM fallback chain.

requests.post is mocked; no network. Covers the Groq request body for
reasoning vs. non-reasoning models, that an empty reply falls through
to the next provider instead of being returned as an answer, and that a
Groq 429 is waited out (as the provider asks, within a budget) before
falling through. time.sleep is mocked; tests never actually wait.
"""

from unittest.mock import MagicMock, patch

import pytest
import requests

from app.agents import orchestrator
from app.config import settings


def _ok(content: str) -> MagicMock:
    response = MagicMock()
    response.json.return_value = {"choices": [{"message": {"content": content}}]}
    response.raise_for_status.return_value = None
    response.status_code = 200
    return response


def _rate_limited(headers: dict[str, str] | None = None) -> MagicMock:
    response = MagicMock()
    response.status_code = 429
    response.headers = headers or {}
    response.raise_for_status.side_effect = requests.HTTPError(
        "429 Client Error: Too Many Requests"
    )
    return response


def _ollama(content: str) -> MagicMock:
    response = MagicMock()
    response.status_code = 200
    response.json.return_value = {"message": {"content": content}}
    response.raise_for_status.return_value = None
    return response


@pytest.fixture
def groq_only(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "openai_api_key", "")
    monkeypatch.setattr(settings, "groq_api_key", "test-key")


@pytest.mark.parametrize(
    ("model", "expected"),
    [("openai/gpt-oss-120b", "low"), ("openai/gpt-oss-20b", "low"), ("llama-3.1-8b-instant", None)],
)
def test_groq_body_sets_reasoning_effort_only_for_reasoning_models(
    monkeypatch: pytest.MonkeyPatch, model: str, expected: str | None
) -> None:
    monkeypatch.setattr(settings, "groq_model", model)
    body = orchestrator._groq_body("sys", "user", 0.0)
    assert body.get("reasoning_effort") == expected
    assert body["model"] == model


def test_groq_body_omits_reasoning_effort_when_disabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "groq_model", "openai/gpt-oss-120b")
    monkeypatch.setattr(settings, "groq_reasoning_effort", "")
    assert "reasoning_effort" not in orchestrator._groq_body("sys", "user", 0.0)


def test_call_llm_returns_first_non_empty_reply(groq_only: None) -> None:
    with patch.object(orchestrator.requests, "post", return_value=_ok('  {"ok": true}  ')):
        assert orchestrator.call_llm("sys", "user", 0.0) == '{"ok": true}'


def test_empty_reply_falls_through_to_next_provider(groq_only: None) -> None:
    """Groq answers with '' (reasoning ate the budget); Ollama is tried next."""
    ollama = MagicMock()
    ollama.json.return_value = {"message": {"content": "from ollama"}}
    ollama.raise_for_status.return_value = None
    with patch.object(orchestrator.requests, "post", side_effect=[_ok(""), ollama]) as post:
        assert orchestrator.call_llm("sys", "user", 0.0) == "from ollama"
    assert post.call_count == 2


def test_all_empty_returns_none(groq_only: None) -> None:
    ollama = MagicMock()
    ollama.json.return_value = {"message": {"content": "   "}}
    ollama.raise_for_status.return_value = None
    with patch.object(orchestrator.requests, "post", side_effect=[_ok(""), ollama]):
        assert orchestrator.call_llm("sys", "user", 0.0) is None


def test_max_tokens_defaults_to_settings_and_can_be_raised(groq_only: None) -> None:
    """A long structured answer (a day plan) can ask for a bigger budget."""
    with patch.object(orchestrator.requests, "post", return_value=_ok("x")) as post:
        orchestrator.call_llm("sys", "user", 0.0)
        orchestrator.call_llm("sys", "user", 0.0, max_tokens=2000)
    budgets = [call.kwargs["json"]["max_tokens"] for call in post.call_args_list]
    assert budgets == [settings.llm_max_tokens, 2000]


# ---------------------------------------------------------------------------
# Rate limits (HTTP 429)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("value", "seconds"),
    [
        ("7", 7.0),
        ("0.5", 0.5),
        ("1.2s", 1.2),
        ("2m59.56s", 179.56),
        ("120ms", 0.12),
        ("1h", 3600.0),
        ("soon", None),
        ("", None),
        ("3x", None),
    ],
)
def test_parse_duration(value: str, seconds: float | None) -> None:
    parsed = orchestrator._parse_duration(value)
    if seconds is None:
        assert parsed is None
    else:
        assert parsed == pytest.approx(seconds)


@pytest.mark.parametrize(
    ("headers", "expected"),
    [
        ({"retry-after": "3", "x-ratelimit-reset-tokens": "1.5s"}, 3.0),
        ({"x-ratelimit-reset-tokens": "1.5s"}, 1.5),
        ({"retry-after": "garbage", "x-ratelimit-reset-tokens": "250ms"}, 0.25),
        ({}, None),
    ],
)
def test_rate_limit_wait_prefers_retry_after_then_token_reset(
    headers: dict[str, str], expected: float | None
) -> None:
    wait = orchestrator._rate_limit_wait(_rate_limited(headers))
    assert wait == pytest.approx(expected or settings.llm_rate_limit_default_wait_seconds)


def test_groq_429_is_retried_after_retry_after(groq_only: None) -> None:
    responses = [_rate_limited({"retry-after": "2"}), _ok("hello")]
    with (
        patch.object(orchestrator.requests, "post", side_effect=responses) as post,
        patch.object(orchestrator.time, "sleep") as sleep,
    ):
        assert orchestrator.call_llm("sys", "user", 0.0) == "hello"
    assert post.call_count == 2
    sleep.assert_called_once_with(2.0)


def test_groq_429_uses_token_reset_when_no_retry_after(groq_only: None) -> None:
    responses = [_rate_limited({"x-ratelimit-reset-tokens": "1.75s"}), _ok("hello")]
    with (
        patch.object(orchestrator.requests, "post", side_effect=responses),
        patch.object(orchestrator.time, "sleep") as sleep,
    ):
        assert orchestrator.call_llm("sys", "user", 0.0) == "hello"
    sleep.assert_called_once_with(1.75)


def test_groq_429_retries_are_bounded_then_fall_through(
    groq_only: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """After max retries Groq is given up on and Ollama is tried, as today."""
    monkeypatch.setattr(settings, "llm_rate_limit_max_retries", 2)
    responses = [_rate_limited({"retry-after": "1"}) for _ in range(3)] + [_ollama("from ollama")]
    with (
        patch.object(orchestrator.requests, "post", side_effect=responses) as post,
        patch.object(orchestrator.time, "sleep") as sleep,
    ):
        assert orchestrator.call_llm("sys", "user", 0.0) == "from ollama"
    assert post.call_count == 4  # 3 Groq attempts + Ollama
    assert sleep.call_count == 2


def test_groq_429_gives_up_when_wait_exceeds_budget(
    groq_only: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A reset further off than the budget allows isn't waited for at all."""
    monkeypatch.setattr(settings, "llm_rate_limit_max_wait_seconds", 20.0)
    responses = [_rate_limited({"retry-after": "45"}), _ollama("from ollama")]
    with (
        patch.object(orchestrator.requests, "post", side_effect=responses) as post,
        patch.object(orchestrator.time, "sleep") as sleep,
    ):
        assert orchestrator.call_llm("sys", "user", 0.0) == "from ollama"
    assert post.call_count == 2
    sleep.assert_not_called()


def test_groq_429_total_wait_is_capped(groq_only: None, monkeypatch: pytest.MonkeyPatch) -> None:
    """Waits add up per call; the one that would cross the budget is skipped."""
    monkeypatch.setattr(settings, "llm_rate_limit_max_retries", 5)
    monkeypatch.setattr(settings, "llm_rate_limit_max_wait_seconds", 20.0)
    responses = [_rate_limited({"retry-after": "8"}) for _ in range(3)] + [_ollama("from ollama")]
    with (
        patch.object(orchestrator.requests, "post", side_effect=responses),
        patch.object(orchestrator.time, "sleep") as sleep,
    ):
        assert orchestrator.call_llm("sys", "user", 0.0) == "from ollama"
    assert [c.args[0] for c in sleep.call_args_list] == [8.0, 8.0]


def test_all_providers_rate_limited_returns_none(groq_only: None) -> None:
    ollama_down = requests.ConnectionError("connection refused")
    responses = [_rate_limited({"retry-after": "45"}), ollama_down]
    with (
        patch.object(orchestrator.requests, "post", side_effect=responses),
        patch.object(orchestrator.time, "sleep"),
    ):
        assert orchestrator.call_llm("sys", "user", 0.0) is None


def test_429_wait_is_logged(groq_only: None, caplog: pytest.LogCaptureFixture) -> None:
    responses = [_rate_limited({"retry-after": "2"}), _ok("hello")]
    with (
        patch.object(orchestrator.requests, "post", side_effect=responses),
        patch.object(orchestrator.time, "sleep"),
        caplog.at_level("INFO", logger=orchestrator.logger.name),
    ):
        orchestrator.call_llm("sys", "user", 0.0)
    assert "Groq rate limited (429); waiting 2.00s" in caplog.text
