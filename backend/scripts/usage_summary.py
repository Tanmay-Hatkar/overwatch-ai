"""
usage_summary.py — Pull the private usage log's daily summary (ADR-0036).

Reads GET /usage/summary (or GET /usage/events with --raw) from a running
backend and prints it: a short readable report by default, or the JSON.

Credentials: a bearer token that may read the account's usage log. Either
  - the server's USAGE_REPORT_TOKEN (reads only USAGE_REPORT_EMAIL's log), or
  - a session token from the app (it reads that signed-in account).

Usage (from backend/; needs only `requests`):
  export OVERWATCH_API_BASE_URL=https://<your-backend>.up.railway.app
  export OVERWATCH_USAGE_TOKEN=<USAGE_REPORT_TOKEN value>
  python scripts/usage_summary.py                          # today, readable
  python scripts/usage_summary.py --day 2026-12-15 --timezone America/Toronto
  python scripts/usage_summary.py --days 7 --json > week.json   # weekly review
  python scripts/usage_summary.py --day 2026-12-15 --raw        # raw events

Flags override the environment: --base-url, --token. --timezone defaults to
OVERWATCH_TIMEZONE, else UTC; it decides where each local day begins.
"""

import argparse
import json
import os
import sys
from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import requests

_TIMEOUT_SECONDS = 30


def _args(argv: list[str]) -> argparse.Namespace:
    """Parse the command line."""
    parser = argparse.ArgumentParser(description="Print the Hyperfocus usage-log summary.")
    parser.add_argument("--base-url", default=os.environ.get("OVERWATCH_API_BASE_URL", ""))
    parser.add_argument("--token", default=os.environ.get("OVERWATCH_USAGE_TOKEN", ""))
    parser.add_argument("--timezone", default=os.environ.get("OVERWATCH_TIMEZONE", "UTC"))
    parser.add_argument("--day", type=date.fromisoformat, help="YYYY-MM-DD (default: today)")
    parser.add_argument("--days", type=int, default=1, help="How many days ending at --day")
    parser.add_argument("--json", action="store_true", help="Print JSON instead of a report")
    parser.add_argument("--raw", action="store_true", help="Raw events for the range (JSON)")
    return parser.parse_args(argv)


def _get(base_url: str, token: str, path: str, params: dict[str, str]) -> Any:
    """
    GET a usage endpoint and return its JSON.

    Raises:
        SystemExit: On a network error or a non-200 answer, with the reason.
    """
    url = f"{base_url.rstrip('/')}{path}"
    try:
        response = requests.get(
            url,
            params=params,
            headers={"Authorization": f"Bearer {token}"},
            timeout=_TIMEOUT_SECONDS,
        )
    except requests.RequestException as exc:
        raise SystemExit(f"Could not reach {url}: {exc}") from exc
    if response.status_code != 200:
        raise SystemExit(f"{url} answered {response.status_code}: {response.text[:300]}")
    return response.json()


def _pct(rate: float | None) -> str:
    """0.25 -> '25%', None -> '-'."""
    return "-" if rate is None else f"{rate * 100:.0f}%"


def _pairs(counts: dict[str, int]) -> str:
    """{'a': 1} -> 'a 1' (or '-' when empty)."""
    return ", ".join(f"{k} {v}" for k, v in counts.items()) or "-"


def _report(s: dict[str, Any]) -> str:
    """A day's summary as a short readable report."""
    app, nudges, blocks, chat, errors = s["app"], s["nudges"], s["blocks"], s["chat"], s["errors"]
    top = ", ".join(f"{d['name']} {d['count']}" for d in nudges["top_distractors"]) or "-"
    lines = [
        f"== {s['date']} ({s['timezone']}) — {s['total_events']} events"
        + ("" if s["enabled"] else "  [usage log is OFF]"),
        f"App      opens {app['opens']} (launch {app['launches']}, foreground "
        f"{app['foregrounds']}); screens: {_pairs(app['screen_views'])}",
        f"Nudges   shown {nudges['shown']}, distractions {nudges['distractions']}; "
        f"answered {_pct(nudges['answered_rate'])}, went back {_pct(nudges['went_back_rate'])}; "
        f"median response {nudges['median_response_ms'] or '-'} ms",
        f"         responses: {_pairs(nudges['responses'])}",
        f"         top distractors: {top}",
        f"Blocks   started {blocks['started']}, kept {blocks['kept']}, moved {blocks['moved']}, "
        f"skipped {blocks['skipped']}, edited {blocks['edited']}",
        f"Plans    created {_pairs(s['plans']['created'])}; changed "
        f"{_pairs(s['plans']['changed'])}; deleted {s['plans']['deleted']}; "
        f"day plans proposed {s['plans'].get('day_plans_proposed', 0)}, "
        f"locked in {s['plans'].get('day_plans_confirmed', 0)}",
        f"Chat     {chat['messages']} messages, avg length {chat['average_length'] or '-'}, "
        f"failed {chat['failed']}",
        f"Remind   delivered {s['reminders']['delivered']}; "
        f"responses: {_pairs(s['reminders']['responses'])}",
        f"Errors   {errors['total']} ({_pairs(errors['by_type'])})",
    ]
    lines += [
        f"         {i['at']} {i['type']} {json.dumps(i['properties'])}" for i in errors["items"]
    ]
    lines += [f"Perms    {p['at']} {json.dumps(p['properties'])}" for p in s["permissions"]]
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    """Fetch and print the summary (or raw events). Returns the exit code."""
    args = _args(argv)
    if not args.base_url or not args.token:
        raise SystemExit("Set OVERWATCH_API_BASE_URL and OVERWATCH_USAGE_TOKEN (or pass flags).")
    end = args.day or datetime.now(ZoneInfo(args.timezone)).date()
    start = end - timedelta(days=max(args.days, 1) - 1)
    if args.raw:
        params = {"start": start.isoformat(), "end": end.isoformat(), "timezone": args.timezone}
        print(json.dumps(_get(args.base_url, args.token, "/usage/events", params), indent=2))
        return 0
    days = [start + timedelta(days=i) for i in range((end - start).days + 1)]
    summaries = [
        _get(
            args.base_url,
            args.token,
            "/usage/summary",
            {"day": d.isoformat(), "timezone": args.timezone},
        )
        for d in days
    ]
    if args.json:
        print(json.dumps(summaries[0] if len(summaries) == 1 else summaries, indent=2))
    else:
        print("\n\n".join(_report(s) for s in summaries))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
