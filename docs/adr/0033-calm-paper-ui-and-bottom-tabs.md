# 0033: A calm "paper" look and a bottom tab bar for the mobile app

- **Status:** Accepted
- **Date:** 2026-12-02
- **Deciders:** Tanmay Hatkar

## Context

The owner asked for a pause on features and a pass over the whole UI: "we
need a good user friendly UI", taking cues from other apps.

What the app looked like before this pass:

- A near-black theme with a bright orange accent. The accent and the
  "from earlier" amber were almost the same hue, so the block in progress
  and a slipped plan looked alike, against ADR-0025's intent that only the
  amber says "earlier".
- Goals, the morning brief and the evening reflection were reachable only
  through four small icons in the Today header. Nothing on screen said
  they existed.
- Each screen and modal drew its own buttons, headers and sheets, so
  heights, radii and pressed states drifted from screen to screen. Some
  icon buttons were 28–38dp, under the 44dp touch-target minimum.

We looked at planners known for calm, friendly UI:

- **Structured**: a vertical day timeline where each block is a round
  marker on a rail, with times on the left.
- **Tiimo**: soft tints and rounded shapes; the plan reads as gentle, not
  urgent.
- **Sunsama**: a daily planning ritual in the morning and a shutdown
  ritual at night, written in a quieter, journal-like register.
- **Things 3**: lots of white space, one accent colour, clear checkboxes,
  grouped settings in its edit sheets.
- **Todoist**: bottom tabs for the main areas, and one obvious quick-add.

## Decision

1. **Light "paper" theme.** A warm off-white canvas (`#F7F5F1`), white
   cards with soft shadows, and dark warm-grey text. `app.json` already
   declared `userInterfaceStyle: "light"`, so the app now matches it.
2. **One calm indigo accent** (`#5B5BD6`) for "now", primary actions and
   the selected tab. Amber (`#9A5800` on `#FFF5E3`) is kept only for
   "from earlier", and red (`#C62F2F`) only for destructive actions, so
   ADR-0025's "no judgment colours" rule now holds visually too.
3. **Tokens in one place.** `mobile/src/theme.js` defines colour, a type
   scale (`type.largeTitle` … `type.caption`, nothing readable under 12),
   spacing, radii, `elevation` shadows (cross-platform `boxShadow`), a
   serif for the daily notes, and `touchTarget = 44`. Screens use only
   these tokens.
4. **Shared components** in `mobile/src/components/`: `Button` (primary,
   secondary, soft, outline, ghost, danger), `IconButton` (44dp, always
   labelled), `ScreenHeader` (large title, eyebrow, subtitle, actions),
   `Sheet` (the bottom sheet the todo and goal editors share),
   `SegmentedControl` and `EmptyState`.
5. **Bottom tab bar** (`@react-navigation/bottom-tabs`): **Today, Chat,
   Goals, Reflect**. The selected tab gets a soft accent pill behind its
   icon. It replaces the native stack, which had nothing left to push.
6. **Briefing goes inside Reflect.** The Reflect tab holds the morning
   brief and the evening reflection behind a Morning/Evening switch. It
   opens on the morning brief from 5:00 until 15:00 and on the evening
   reflection otherwise (`dailyNoteFor` in `lib/focus.js`). Today shows a
   slim card under the greeting that opens whichever note fits the time.
   The daily notes' text is set in a serif on a paper card (Sunsama's
   ritual feel).
7. **Today, restyled.** A large greeting header (Help and Account stay on
   the right), the Now/Next card as a raised white card with a progress
   bar for the running block, and a Structured-style timeline with round
   markers on a rail: an accent ring for the block in progress, a tick
   once done, amber for a block that slipped by, and a hollow dot for
   later ones. ADR-0025's capture-first bar stays as a floating pill above
   the tab bar, with the manual `+` beside it.

Contrast was measured for every pair used for readable text; the lowest
are `textMuted` on the muted surface (4.62:1) and `danger` on its soft
tint (4.78:1). Body text is 15.4:1.

No behaviour changed: same data, same actions, same Android-only
features (reminders, ring alarm, widget, focus guard). The only copy
changed is what moved: the onboarding goals card now says goals are in
the Goals tab instead of behind the ↻ button.

## Alternatives considered

- **Keep the dark theme and refine it.** Rejected: every reference app
  defaults to light for planning, a warm light canvas reads as calmer,
  and the dark palette's orange-vs-amber clash would have needed a new
  accent anyway.
- **Light and dark themes following the system setting.** Rejected for
  now: every style is a static `StyleSheet`, so theming would mean
  turning each one into a hook. It can come later on top of these tokens.
- **Briefing as a fifth tab.** Rejected: five tabs crowd a phone, and the
  brief and reflection are the same kind of thing, a short note at either
  end of the day.
- **A hand-rolled tab bar.** Rejected: `@react-navigation/bottom-tabs`
  is the standard companion to the navigation library already used, and
  it handles safe areas, keyboard hiding and web.
- **Drop the capture bar now that Chat is a tab.** Rejected: ADR-0025
  made capture the main action on Today, and one tap from the home screen
  matters more than the extra space.

## Consequences

### Positive

- Every part of the core loop is one tap away and labelled.
- "Now", "earlier" and "destructive" have distinct colours.
- New screens get the same look by using the tokens and shared
  components; the HANDBOOK points there.
- Buttons and icon buttons meet the 44dp touch target.

### Negative

- Adds `@react-navigation/bottom-tabs` (and bumps `@react-navigation/native`
  to 7.5 within its existing `^7.3` range); `@react-navigation/native-stack`
  is removed.
- The Android home-screen widget and the notification accent are native
  and still orange; they don't match the app yet.
- Chat is now a tab that stays mounted. To keep the old behaviour it
  reloads its history whenever the tab regains focus, and a new draft from
  the walkthrough still replaces the input. A half-typed message now
  survives switching tabs.

## References

- ADR-0025 (home-screen focus, no judgment colours), ADR-0028 (Today
  screen), ADR-0030 (web preview), ADR-0032 (onboarding).
- Structured, Tiimo, Sunsama, Things 3 and Todoist, as described above.
