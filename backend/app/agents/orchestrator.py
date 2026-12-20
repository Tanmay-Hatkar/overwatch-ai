"""
orchestrator.py — LLM caller with provider fallback chain.

The fallback order is OpenAI -> Groq -> Ollama. Each provider is tried in
sequence; the first that's configured and succeeds returns the reply.
If all fail, returns None.

The rest of the codebase never imports OpenAI/Groq/Ollama directly —
everything goes through call_llm(). Adding a new provider means:
  1. Write a _call_<provider>(...) function with the same signature
  2. Add it to the _PROVIDERS list below
No other code changes.

This is the Strategy + Chain of Responsibility patterns in practice.

Groq calls wait out HTTP 429 rate limits (honoring retry-after or
x-ratelimit-reset-tokens, within a per-call budget) before falling through.
"""

import logging
import re
import time

import requests

from app.config import settings

logger = logging.getLogger(__name__)

_HTTP_TOO_MANY_REQUESTS = 429
# One "<number><unit>" part of a Go-style duration such as "2m59.56s" or "120ms".
_DURATION_PART = re.compile(r"(\d+(?:\.\d+)?)(ms|h|m|s)")
_DURATION_UNIT_SECONDS = {"h": 3600.0, "m": 60.0, "s": 1.0, "ms": 0.001}


# ---------------------------------------------------------------------------
# Rate-limit (HTTP 429) handling
# ---------------------------------------------------------------------------


def _parse_duration(value: str) -> float | None:
    """
    Parse a provider reset time into seconds.

    Args:
        value: Plain seconds ("7", "0.5") or a Go-style duration ("2m59.56s",
            "120ms"), as sent in retry-after and x-ratelimit-reset-* headers.

    Returns:
        The duration in seconds, or None if the value can't be read.
    """
    value = value.strip()
    try:
        return max(float(value), 0.0)
    except ValueError:
        pass
    parts = _DURATION_PART.findall(value)
    if not parts or "".join(n + u for n, u in parts) != value:
        return None
    return sum(float(n) * _DURATION_UNIT_SECONDS[u] for n, u in parts)


def _rate_limit_wait(response: requests.Response) -> float:
    """
    How long a 429 response asks the caller to wait before retrying.

    Prefers retry-after, then x-ratelimit-reset-tokens (Groq's per-minute
    token budget, usually the limit hit), then a configured default.

    Args:
        response: The 429 response.

    Returns:
        Seconds to wait.
    """
    for header in ("retry-after", "x-ratelimit-reset-tokens"):
        raw = response.headers.get(header)
        if raw:
            seconds = _parse_duration(raw)
            if seconds is not None:
                return seconds
    return settings.llm_rate_limit_default_wait_seconds


def _post_with_rate_limit_retry(provider: str, url: str, **kwargs: object) -> requests.Response:
    """
    POST, waiting out HTTP 429s as long as the provider asks.

    Retries at most settings.llm_rate_limit_max_retries times, and gives up
    early when the next wait would push this call's total waiting past
    settings.llm_rate_limit_max_wait_seconds. A 429 that is given up on is
    returned like any other response, so raise_for_status() fails it and
    call_llm() moves on to the next provider.

    Args:
        provider: Provider name, for logs.
        url: Endpoint to POST to.
        **kwargs: Passed to requests.post.

    Returns:
        The last response received.

    Raises:
        requests.RequestException: If the request itself fails.
    """
    waited = 0.0
    for attempt in range(settings.llm_rate_limit_max_retries + 1):
        response = requests.post(url, **kwargs)
        if response.status_code != _HTTP_TOO_MANY_REQUESTS:
            return response
        wait = _rate_limit_wait(response)
        if attempt == settings.llm_rate_limit_max_retries:
            logger.warning(f"LLM provider {provider} still rate limited after {attempt} retries")
            break
        if waited + wait > settings.llm_rate_limit_max_wait_seconds:
            logger.warning(
                f"LLM provider {provider} rate limited; reset in {wait:.2f}s would exceed "
                f"the {settings.llm_rate_limit_max_wait_seconds:.0f}s wait budget, giving up"
            )
            break
        logger.info(f"LLM provider {provider} rate limited (429); waiting {wait:.2f}s to retry")
        time.sleep(wait)
        waited += wait
    return response


# ---------------------------------------------------------------------------
# Provider implementations
# Each takes (system_prompt, user_prompt, temperature, max_tokens) and
# returns the reply.
# Each raises on failure (HTTP error, timeout, malformed response).
# ---------------------------------------------------------------------------


def _call_openai(system_prompt: str, user_prompt: str, temperature: float, max_tokens: int) -> str:
    """Call OpenAI chat completions API."""
    response = requests.post(
        "https://api.openai.com/v1/chat/completions",
        headers={
            "Authorization": f"Bearer {settings.openai_api_key}",
            "Content-Type": "application/json",
        },
        json={
            "model": settings.openai_model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": temperature,
            "max_tokens": max_tokens,
        },
        timeout=30,
    )
    response.raise_for_status()
    return response.json()["choices"][0]["message"]["content"].strip()


def _is_groq_reasoning_model(model: str) -> bool:
    """True if `model` accepts Groq's reasoning_effort parameter."""
    prefixes = [p.strip() for p in settings.groq_reasoning_model_prefixes.split(",") if p.strip()]
    return any(model.startswith(p) for p in prefixes)


def _groq_body(
    system_prompt: str, user_prompt: str, temperature: float, max_tokens: int | None = None
) -> dict:
    """
    Build the Groq request body.

    For reasoning models, reasoning tokens count against max_tokens. Without
    a low effort they can use the whole budget and leave an empty answer,
    so reasoning_effort is set for those models (and only those: others
    reject the parameter).
    """
    body = {
        "model": settings.groq_model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": temperature,
        "max_tokens": max_tokens or settings.llm_max_tokens,
    }
    if settings.groq_reasoning_effort and _is_groq_reasoning_model(settings.groq_model):
        body["reasoning_effort"] = settings.groq_reasoning_effort
    return body


def _call_groq(system_prompt: str, user_prompt: str, temperature: float, max_tokens: int) -> str:
    """Call Groq API. Same request/response shape as OpenAI."""
    response = _post_with_rate_limit_retry(
        "Groq",
        "https://api.groq.com/openai/v1/chat/completions",
        headers={
            "Authorization": f"Bearer {settings.groq_api_key}",
            "Content-Type": "application/json",
        },
        json=_groq_body(system_prompt, user_prompt, temperature, max_tokens),
        timeout=30,
    )
    response.raise_for_status()
    return response.json()["choices"][0]["message"]["content"].strip()


def _call_ollama(system_prompt: str, user_prompt: str, temperature: float, max_tokens: int) -> str:
    """Call local Ollama instance. Different response shape than OpenAI."""
    response = requests.post(
        f"{settings.ollama_base_url}/api/chat",
        json={
            "model": settings.ollama_model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "stream": False,
            "options": {
                "temperature": temperature,
                "num_predict": max_tokens,
            },
        },
        timeout=60,  # Ollama is slower than cloud providers
    )
    response.raise_for_status()
    return response.json()["message"]["content"].strip()


# ---------------------------------------------------------------------------
# Provider registry — order defines fallback priority
# ---------------------------------------------------------------------------

_PROVIDERS = [
    {"name": "OpenAI", "fn": _call_openai, "enabled": lambda: bool(settings.openai_api_key)},
    {"name": "Groq", "fn": _call_groq, "enabled": lambda: bool(settings.groq_api_key)},
    {"name": "Ollama", "fn": _call_ollama, "enabled": lambda: True},  # always tried as last resort
]


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------


def call_llm(
    system_prompt: str,
    user_prompt: str,
    temperature: float | None = None,
    max_tokens: int | None = None,
) -> str | None:
    """
    Call an LLM via the provider fallback chain.

    Tries providers in order (OpenAI -> Groq -> Ollama). Skips providers
    that aren't configured. Catches and logs each failure before moving
    to the next.

    Args:
        system_prompt: System role message (persona, rules, output format).
        user_prompt: User role message (the actual question or task).
        temperature: Sampling temperature. Pass 0.0 for deterministic
            structured output (JSON parsing, classification). Defaults to
            settings.llm_temperature (0.7) for creative tasks.
        max_tokens: Output token budget. Defaults to settings.llm_max_tokens;
            pass more for long structured output (a whole day plan).

    Returns:
        The first successful, non-empty LLM reply (stripped), or None if
        every configured provider failed or returned nothing.
    """
    if temperature is None:
        temperature = settings.llm_temperature
    if max_tokens is None:
        max_tokens = settings.llm_max_tokens

    for provider in _PROVIDERS:
        if not provider["enabled"]():
            logger.debug(f"LLM provider {provider['name']} skipped (not configured)")
            continue
        try:
            reply = provider["fn"](system_prompt, user_prompt, temperature, max_tokens)
            if not reply:
                # e.g. a reasoning model that ran out of tokens before
                # answering. An empty string isn't an answer; try the next.
                logger.warning(f"LLM provider {provider['name']} returned an empty reply")
                continue
            logger.info(f"LLM reply from {provider['name']} ({len(reply)} chars)")
            return reply
        except Exception as e:
            logger.warning(f"LLM provider {provider['name']} failed: {e}")
            continue

    logger.error("All LLM providers failed (none configured or all errored)")
    return None
