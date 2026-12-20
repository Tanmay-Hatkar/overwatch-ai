# 0042: The day planner plans any day, not just today

- **Status:** Accepted (supersedes ADR-0040's today-only limit)
- **Date:** 2026-12-19
- **Deciders:** Tanmay Hatkar

## Context

ADR-0040 shipped a planner for the rest of today only. In production, at
22:35 in Toronto, the developer wrote "I want to plan my tomorrow day. I
have a part time shift at 6am to 1:40 … hit the gym tomorrow and finish
two videos of system design". The intent prompt only knew "plan TODAY", so
the classifier answered as `general` — "It seems you want to plan for
tomorrow instead of today… would you like to focus on tomorrow?" — and kept
doing so after "Yes for tomorrow" and "I want to focus on tomorrow's plan".
No plan was ever produced. Planning tomorrow the night before is the most
natural time to plan, and the developer also wants to name any day ("plan
Saturday", "plan Dec 24").

## Decision

1. **A plan is for one target day**: today or any day the user names, up
   to `DAY_PLAN_MAX_DAYS_AHEAD` (366) days out. The intent call returns
   `plan_date` (copied from the date lookup table) with `plan_day`.
2. **The server decides the day** (`services/date_resolution.py`), in the
   user's timezone: today or tomorrow when a clause asks to plan it
   ("tomorrow", "tmrw", "tomorrows" and other spellings; see 8); else the
   day of the plan being adjusted; else the intent call's `plan_date` (a
   date written in a past year rolls to its next occurrence); else today —
   or tomorrow from `DAY_PLAN_EVENING_HOUR` (20:00) on, when little of
   today is left. A past
   day or one beyond the limit gets one plain sentence saying what can be
   planned, not a question loop.
3. **Confirmations are planning turns.** The intent prompt says that
   answering or confirming a planning question ("yes, for tomorrow", "I
   want to focus on tomorrow's plan") is `plan_day`, never to reply that
   only today can be planned, and never to ask which day. The planner reads
   the earlier brain-dump from the conversation.
4. **Stated fixed times are fixed blocks.** The planner may return `fixed`
   blocks for times the user said they're taken ("shift 6am to 1:40", "home
   by 2:30") at exactly those times; tasks without times go in the open
   time after them. Blocks may carry an `end` ("HH:MM") and the server works
   out the length from it, reading an end at or before the start as 12
   hours later ("6am to 1:40" is 06:00–13:40): in testing, the model turned
   that shift into 1 hour 40 minutes when it had to give a length itself.
   Anything the user mentioned is a task, even a nap; breaks are only the
   ones the planner adds. Calendar events and timed commitments on the target day
   are still added by the server from real data; an LLM fixed block that
   starts with one of those is dropped. A stated fixed block is marked
   `stated` and saved at lock-in as a commitment of the kind the planner
   gave it (`event` when none), so the shift gets a reminder and shows on
   Today; fixed blocks from the calendar or existing commitments are never
   saved. "Add it to my calendar" means the app's own commitments: Google
   Calendar stays read-only (ADR-0031).
5. **No "past" rule for a later day.** Today, nothing may start before now
   (rounded up). On a later day the prompt starts the plan at a sensible
   wake time (`DAY_PLAN_WAKE_HOUR`, 07:00, earlier if the user says so) and
   the server only keeps blocks on that day; a stated fixed block may start
   before the wake time.
6. **Every reply names the day.** The planner is asked to start with it
   ("Here's tomorrow."); when it doesn't, the server prefixes "This is for
   tomorrow." The lock-in reply says the day too, and the plan card is
   headed "Tomorrow's plan" / "Saturday's plan".
7. Lock-in keeps its transaction, dedupe, receipt and Undo: the blocks
   carry full timestamps, so they are saved on the target day, and a saved
   stated block counts as created, so Undo removes it.
8. **"Plan tomorrow" beats the LLM's date.** When a clause asks to plan
   today or tomorrow ("plan my tomorrow day", "tomorrow's plan", and with
   no plan pending "for tomorrow"), the server's reading wins over the
   intent call's `plan_date`; a phrase that says plan outranks a loose
   "for tomorrow". A day mentioned in passing ("I have a call at 5 today")
   doesn't count. While a plan is pending, its day holds unless "plan" is
   followed by a day ("plan Saturday instead", "plan for Dec 24"), so an
   adjustment ("plan in a nap") never moves the plan by accident. Weekdays and dates ("Saturday", "Dec 24")
   are left to the LLM's `plan_date`; the reply names the day, so the user
   can correct it.

## Alternatives considered

- **Today and tomorrow only:** rejected; naming a day ("Saturday") costs
  nothing more once the date is carried, and the developer asked for it.
- **Weekly or multi-day plans:** out of scope; one day at a time keeps the
  plan card readable and the prompt small. A request for a week gets one
  plain sentence offering to start with the first day.
- **Resolve the day entirely in the LLM:** rejected; the production loop
  was the LLM. The server's keyword and evening rules are a cheap backstop
  for a missing or wrong `plan_date`.
- **Keep tomorrow on a separate intent:** rejected; one intent with a date
  is simpler for the classifier and the client.

## Consequences

### Positive

- "Plan my tomorrow" the night before works, and so does "plan Saturday".
- The confirmation loop is gone: a confirmation plans from context.
- Shifts and other stated commitments shape the plan without being saved
  as todos.

### Negative

- After 8pm, "plan my day" means tomorrow; someone planning a late night
  has to say "tonight" or "today".
- Far-off absolute dates rely on the LLM writing the right year; the
  server corrects only a date in a past year.

## References

- ADR-0040 (day planner), ADR-0041 (commitment kinds), ADR-0003 (date
  lookup table)
