# 0028: The home screen becomes a "Today" screen (timeline + Now/Next)

- **Status:** Accepted
- **Date:** 2026-11-30
- **Deciders:** Tanmay Hatkar

## Context

Overwatch is becoming a productivity app that plans the user's day and keeps
distractions away while they work. ADR-0027 made commitments into timed blocks
with a start, an optional length (`duration_minutes`), and a guard flag
(`focus`). The home screen still showed a to-do list grouped by date bucket
(From earlier / Today / Upcoming / No due date), so it could not show a block's
length, where the user is in the day, or which blocks are guarded.

The home screen had picked up other things over time:

- The "Up next" card (ADR-0025) only knew start times. With lengths, the useful
  question is "what am I in right now, and for how much longer?"
- Weekly goals (ADR-0026) sat between the card and the list. They are about the
  week, not about today.
- A section-tag filter row and a section picker on the edit form (`group_name`)
  were still on screen. ADR-0023 had cut manual grouping as list-management
  ceremony, and the UI was never removed.

## Decision

The home screen becomes the **Today screen** (`TodayScreen.js`), laid out top
to bottom:

1. **Now/Next card** (`NowNextCard.js`). It shows the block in progress with the
   time left, when it ends, and what follows. If no block is in progress, it
   shows the next block (within 12 hours) with a countdown, the reminder line,
   and the block's length. If nothing is coming up, it falls back to ADR-0025's
   gentle "Still on?" for the most recent item that slipped by. Guarded blocks
   show a shield and "Guarded".
2. **Today's plan**: a timeline of every commitment that starts today, or that
   started earlier and runs past midnight into today. Each row shows the start
   time, the end time if the block has a length, and a rail dot for its phase
   (past, in progress, or later). If no block is in progress, a "now" line sits
   between past and upcoming blocks. Done blocks stay on the timeline, dimmed,
   so the day reads as a whole.
3. **Anytime today**: open todos with no time.
4. **From earlier**: open items from previous days, in amber, never red
   (ADR-0025).
5. **Coming up**: future days. **Done**: everything done that isn't on today's
   timeline.

Only open and done commitments appear; abandoned ones (dropped in chat) stay
hidden, as they were on the old list.

Bucketing (`planToday`, `todaySections`, `nowMarkerIndex`) and Now/Next
selection (`pickNowNext`) are pure functions in `mobile/src/lib/today.js` with
Jest tests. The screen re-reads the clock every 30 seconds (`useNow`), so the
time left and the now line keep moving. A block without a length is a point in
time, so it is never "in progress".

**Weekly goals move to a Goals screen** (`GoalsScreen.js`), one tap from a
header icon on Today. The goal components, hook, and API are unchanged.

**The section-tag UI is removed** from the client: the filter chips, the pill
on each row, the picker in the edit sheet, and `group_name` in
`createCommitment`. The backend `group_name` column and API field stay as they
are, so existing data is kept and older clients keep working. The client no
longer sends the field, so the server keeps whatever is stored.

## Alternatives considered

- **A proportional, hour-grid calendar view** (block height scales with
  duration): rejected for now. It wastes space on empty hours on a phone, and
  ADR-0022 rejected a calendar grid as a home-screen surface. An ordered list
  with start/end times shows the same plan more compactly. A later milestone
  can revisit it if Google Calendar events join the timeline.
- **Keep goals on Today, collapsed:** rejected. Even collapsed, they pull the
  screen away from "plan this one day". Goals are a weekly view, so one tap
  away is close enough.
- **Keep section tags as an optional filter:** rejected. ADR-0023 already cut
  them, and timed blocks and the timeline replace the organising job they did.
- **Leave `pickUpNext` in place and add a second "now" card:** rejected. Two
  cards answering nearly the same question compete for the top of the screen.

## Consequences

### Positive

- The first screen shows the day as a plan: where the user is in it, how long
  the current block has left, and what's guarded.
- The Now/Next card is ready to carry the distraction guard when it ships,
  because it already knows which block is running and whether it's guarded.
- All the day logic is pure and unit-tested, without React.

### Negative

- Section tags already stored in `group_name` are no longer visible anywhere in
  the app. The data is kept, but the user can't see or edit it.
- Goals are one tap further away. Users who logged goals from the home screen
  now go through the header icon or chat.
- A timed item without a length can't show as "in progress". The user has to
  give it a length for the card to show the time left.

## References

- ADR-0022 (calendar demoted: no calendar grid as a home surface)
- ADR-0023 (v1 refocus: groups/sections cut as ceremony)
- ADR-0025 (Up next card, "from earlier" amber, no judgment visuals)
- ADR-0026 (weekly rate goals)
- ADR-0027 (timed blocks: `duration_minutes`, `focus`)
