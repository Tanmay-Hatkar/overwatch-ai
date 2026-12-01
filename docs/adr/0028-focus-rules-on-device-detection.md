# 0028: Focus rules — detect distractions on the device, sync only outcomes

- **Status:** Accepted
- **Date:** 2026-11-30
- **Deciders:** Tanmay Hatkar

## Context

Overwatch is becoming a productivity app that keeps distractions away while
the user works, on the phone and in the laptop browser. ADR-0027 made a
commitment a timed block (`duration_minutes`) that the user can mark as guarded
(`focus`). Clients still can't act on that. They need to know which of today's
blocks are guarded and which apps and sites distract this user.

To spot a distraction, a client has to watch which app is in the foreground or
which site is open. That is some of the most sensitive data a phone or browser
has. A backend that receives it holds a running log of the user's attention,
which then needs protecting, can leak, and could be misused. Nothing the
server does needs that log. To nudge at the right moment, the device only needs
to know the plan and the target list. To help the user later (for example, "you
went back to work 4 of 5 times today"), the server only needs to know what the
user chose to do.

## Decision

**Detection runs on the device. The server receives only outcomes.**

1. **Clients pull the plan.** `GET /focus/today` returns, in one payload a
   client can cache, today's guarded block occurrences (`id`, `text`,
   `reminder_phrase`, `start`, `end`) and the user's distraction targets.
   "Today" is the user's local day (`?timezone=`), the same convention as
   briefings and goals.
2. **Targets are identifiers, not history.** `distraction_targets` stores a
   `kind` (`android_package` or `web_domain`) and a bare value, unique per user.
   A domain is validated as a host name, so a URL is rejected with a 422 and is
   never stored. A domain target covers its subdomains.
3. **Events are outcomes only.** `POST /focus/events` accepts exactly
   `{block_id, outcome, occurred_at}`, where `outcome` is one of `went_back`,
   `moved`, `snoozed`, or `dismissed`. The model forbids extra fields, so a client
   that tries to send a URL, an app id, or usage data gets a 422. The field is
   not silently dropped. The `focus_events` table has no column that could hold
   such data. Events are deleted with their block.
4. **The rule is a pure function.** `services/focus_rules.py` decides which
   blocks are guarded on a day and whether an observed app or host is
   distracting at an instant. It has no I/O, no clock, and no LLM, and
   table-driven tests pin its behaviour so clients can port it exactly.
   Something is distracting only while a guarded block is running
   (`[start, end)`) and a target covers it. Outside blocks, nothing is
   flagged: the app guards the plan, not the user's whole day.
5. **Recurring blocks guard every occurrence.** A daily or weekly guarded
   block is projected onto today at its usual local time. Recurring items only
   roll forward when they are completed (ADR-0015), so an unfinished block from
   yesterday still guards today's slot.

## Alternatives considered

- **Server-side detection: clients stream foreground apps / URLs and the
  server decides:** rejected. It puts the most sensitive data on the server
  to answer a question the device can answer alone, and it fails when the device
  is offline.
- **Store the triggering app or domain on each event ("you were on
  youtube.com"):** rejected. It would rebuild a browsing history one event at a
  time. The outcome alone is enough to reflect on focus.
- **Let the LLM decide what counts as distracting at runtime:** rejected.
  It is non-deterministic, slow, and costly in a path that runs constantly.
  The user's explicit list is predictable and explainable.
- **Accept full URLs or URL patterns as targets:** rejected. Paths carry
  content (video ids, search terms), so domains are the coarsest identifier
  that still works. Path-level blocking can be its own decision later if it's
  needed.
- **An update (PATCH) route for targets:** not added. A target is only
  `(kind, value)`, so changing one means deleting it and adding another. Create,
  list, and delete cover it.

## Consequences

### Positive

- The server never holds what the user looked at, only their own plan, their
  target list, and what they chose to do. A breach or a subpoena reveals no
  browsing or app-usage history.
- Clients can keep guarding offline from the cached `/focus/today` payload.
- One pure function defines "distracting", so the phone, the browser
  extension, and the server can't drift apart without a test noticing.

### Negative

- The server can't verify that a client enforced anything. Outcomes are
  self-reported by the user's own device.
- Analytics stop at outcomes. "Which site pulls you away most" can't be
  answered server-side, by design.
- Each client has to reimplement the rule (Kotlin, extension JS) and keep it
  consistent with `focus_rules.py`.
- A daily block that started late yesterday and runs past midnight appears
  twice in `/focus/today` (yesterday's spill-over and today's occurrence), so
  clients have to key blocks on `(id, start)`, not on `id` alone.

## References

- `backend/migrations/015_focus.sql`, `backend/app/services/focus_rules.py`
- ADR-0013 (user scoping), ADR-0015 (recurring commitments), ADR-0027 (timed
  blocks)
