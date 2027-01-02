# 0054: The app opens on one thing at a time

- **Status:** Accepted
- **Date:** 2027-01-02
- **Deciders:** Tanmay Hatkar

## Context

The app offers a lot: a day plan, chat, goals, reflections, alarms, reminders, a
distraction guard. Its owner, who uses it every day, said they had "no idea how
to use the app". Five tabs of equal weight don't say what it is for. The part no
other app on the phone does is the guard: it knows what the user said they were
doing, and can say it back at the moment they drift.

The pieces were there but apart. The timer could be started only from a
reminder's button, the guard spoke of planned blocks, and a timer nobody stopped
ran for hours and recorded them as work.

## Decision

1. **The app opens on Focus**, built around three moments: start, drift, finish.
   The bar is Focus, Today, Upcoming. Chat opens from Today and has a Back
   button.
2. **Start** asks "What's the one thing you're doing now?" with one box, a length
   and Start. The words become a task for now, or the user's own task when they
   tap a suggestion. At most three suggestions, from today's open tasks and the
   calendar event on now or next.
3. **A session is the existing task timer (ADR-0044),** started from the app as
   well. The phone keeps it, so it is guarded from that moment without a server
   round trip and survives the app being closed and the phone restarting.
4. **Drift:** during a session the popup says "You said:", the exact words and
   the minutes left, with Go back and Take 5 minutes. Take 5 minutes can be used
   once per session. Move it stays on planned blocks. Pausing the session also
   silences the popup for its task, including a planned block that had begun by
   then; later blocks and other tasks' blocks stay guarded.
5. **Finish** asks "Did you do it?". Yes closes the task, Not yet leaves it open,
   and both show one line. A drift is a popup that appeared; a return is Go back
   chosen on one. When the popup wasn't working, drifts are left out instead of
   claimed to be none.
6. **Only time asked for counts:** at most the length picked plus any time
   added. Minutes after the end, until the question is answered or time is
   added, never count. A session ended early counts the minutes run.
   **A forgotten timer is stopped:** 30 minutes past its end, or after 3 hours of
   counting up without an answer. Only the length asked for counts, or the time
   up to the last answer. A session ended or answered on a later day belongs to
   the day it last ran: on the phone it leaves a routine's block today alone.
7. **Goals, Reflect and making alarms are put away, not removed.** One switch on
   each side: `mobile/src/lib/features.js` and `alarms_enabled` in
   `backend/app/config.py`. Chat saves an alarm asked for as a reminder and says
   so. Alarms already saved still ring.

The server's data and API are unchanged, so this app works with the server as it
was before this change.

## Alternatives considered

- **Keep the five tabs and explain them better:** a longer walkthrough for the
  same number of choices.
- **Put the question on top of Today:** it would compete with the day's list, the
  very thing that made the app hard to start using.
- **Store sessions on the server:** needed for a history or a weekly view, which
  are not being built yet. It would also make the summary wait for the network.
- **Delete goals, reflections and alarms:** they work, and may come back.

## Consequences

### Positive

- One obvious thing to do on opening the app.
- The minutes in the summary are never hours nobody worked.
- Real minutes are shown in one place, Focus. Today's "min focused" figure
  (ADR-0033) added up planned lengths, so it is gone; "2 of 4 done" stays.

### Negative

- Drifts and the summary live on the phone only, and only for the last session.
- Work done past the end isn't counted unless the user adds time.
- A late Yes on a repeating task still moves it past today's occurrence once the
  server has it, because the server always rolls to the next future time.
- Chat is one tap further away.
- This supersedes ADR-0033's tab order, ADR-0032's four cards and its example
  button, and ADR-0028's Today as the home screen.

## References

- ADR-0028, ADR-0032, ADR-0033, ADR-0034, ADR-0044, ADR-0046, ADR-0050
