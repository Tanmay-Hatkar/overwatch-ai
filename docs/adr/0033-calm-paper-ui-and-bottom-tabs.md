# 0033: A calm black, orange and white look, light and dark, with a bottom tab bar

- **Status:** Accepted
- **Date:** 2026-12-02 (revised 2026-12-03 after owner review of the preview)
- **Deciders:** Tanmay Hatkar

## Context

The owner asked for a pause on features and a pass over the whole UI: "we
need a good user friendly UI", taking cues from other apps.

What the app looked like before this pass:

- A near-black theme with a bright orange accent. The accent and the
  "from earlier" amber were almost the same hue, so the block in progress
  and a slipped plan looked alike, against ADR-0025's intent that only the
  "earlier" colour says "earlier".
- Goals, the morning brief and the evening reflection were reachable only
  through four small icons in the Today header. Nothing on screen said
  they existed.
- Each screen and modal drew its own buttons, headers and sheets, so
  heights, radii and pressed states drifted from screen to screen. Some
  icon buttons were 28–38dp, under the 44dp touch-target minimum.

The first version of this pass used a light "paper" canvas with an indigo
accent. Reviewing it on the preview, the owner said: "I love the design.
It looks complicated. Also what is the best color for the user's eyes... I
like Black Orange white combo a lot". This revision keeps the structure
and answers both points.

We looked at planners known for calm, friendly UI:

- **Structured**: a vertical day timeline where each block is a marker
  on a rail, with times on the left.
- **Tiimo**: soft tints and rounded shapes; the plan reads as gentle, not
  urgent.
- **Sunsama**: a daily planning ritual in the morning and a shutdown
  ritual at night, written in a quieter, journal-like register.
- **Things 3**: lots of white space, one accent colour, flat rows with
  clear checkboxes, grouped settings in its edit sheets.
- **Todoist**: bottom tabs for the main areas, and one obvious quick-add.

## Decision

1. **Black, orange and white, tuned for the eyes.** The palette avoids the
   two extremes that tire eyes most: pure white backgrounds (glare) and
   pure black text or canvas (harsh contrast and smearing on OLED).
   - **Light:** a warm off-white canvas (`#F6F3EE`) with near-black text
     (`#1C1917`).
   - **Dark:** a near-black canvas (`#121212`, Material's recommendation)
     with off-white text (`#F2EEE8`).
2. **Follows the device.** The app uses the phone's light/dark setting
   (`userInterfaceStyle: "automatic"`, with `expo-system-ui` so Android
   honours it; `prefers-color-scheme` on the web preview). There is no
   in-app switch.
3. **Orange is the one accent, used sparingly.** `#F97316` fills primary
   buttons, the selected tab and the Now card's progress, and marks the
   block in progress on the timeline. Everything else is black, white and
   warm greys: checked boxes, goal progress, the user's chat bubbles and
   chips are near-black (inverted in dark mode).
   - Labels on an orange fill are near-black: white on `#F97316` is only
     2.8:1.
   - Orange text appears only in a darker shade (`accentText`, `#B43B0B`
     light / `#FB923C` dark), and only for the selected tab and small
     accents, never for body text.
   - "From earlier" is a quiet warm grey, so it can't be mistaken for the
     orange "now"; red is only for destructive actions (ADR-0025's "no
     judgment colours").
4. **Simpler screens.** The rules applied everywhere:
   - **Fewer borders and nested cards.** Todo rows are flat, Things-style,
     with no card around each one. Cards drop their borders and keep a
     soft shadow in light mode; in dark mode surfaces step up in lightness
     instead. The goal check-in, chat result tags and daily-note counts
     are no longer boxes inside boxes.
   - **One clear primary action per card.** The Now card has one orange
     Done button; "Move it" and talk-in-chat are quiet text and icon
     actions. A goal card has one orange +1.
   - **No repeated labels.** Guard, reminder lead and repeat show as small
     labelled icons on a row instead of words like "Guarded" on every item.
   - **Shorter secondary text.** Screen subtitles and the daily-note
     shortcut's hint line are gone; section counts are plain numbers, not
     pills.
   - **Today reads at a glance:** greeting, a quiet link to the day's note,
     the Now card as an inverse panel (near-black in light mode, a dark
     orange-brown in dark mode), then the timeline with small dots on the
     rail and the checkbox as the row's single control.
5. **Tokens in one place.** `mobile/src/theme.js` holds both palettes
   (`themes.light`, `themes.dark`), a type scale (`type.largeTitle` …
   `type.caption`, nothing readable under 12), spacing, radii, per-scheme
   `elevation` shadows (cross-platform `boxShadow`), a serif for the daily
   notes, and `touchTarget = 44`. Components read colours with
   `useTheme()` and build styles with `makeStyles(({ color, elevation }) =>
   …)`, which creates each StyleSheet once per scheme.
6. **Shared components** in `mobile/src/components/`: `Button` (primary,
   secondary, soft, outline, ghost, danger), `IconButton` (44dp, always
   labelled), `ScreenHeader` (large title, eyebrow, actions), `Sheet` (the
   bottom sheet the todo and goal editors share), `SegmentedControl` and
   `EmptyState`.
7. **Bottom tab bar** (`@react-navigation/bottom-tabs`): **Today, Chat,
   Goals, Reflect**. The selected tab's icon fills in and turns orange. It
   replaces the native stack, which had nothing left to push.
8. **Briefing goes inside Reflect.** The Reflect tab holds the morning
   brief and the evening reflection behind a Morning/Evening switch. It
   opens on the morning brief from 5:00 until 15:00 and on the evening
   reflection otherwise (`dailyNoteFor` in `lib/focus.js`); the link under
   Today's greeting opens whichever fits the time. The notes are set in a
   serif on a plain card (Sunsama's ritual feel).
9. **The capture bar stays.** ADR-0025's capture-first bar floats above
   the tab bar as a pill, with the manual `+` beside it.

Contrast was measured (WCAG 2.x) for every pair used for readable text, and
`src/theme.contrast.test.js` keeps it at 4.5:1 or better in both themes.
Lowest pairs: light `textMuted` on the muted surface 4.80:1, `accentText`
on its tint 5.07:1, near-black on orange 6.24:1; dark `textMuted` on the
muted surface 5.30:1, `danger` on its tint 5.53:1. Body text is 15.8:1
(light) and 16.2:1 (dark).

No behaviour changed: same data, same actions, same Android-only
features (reminders, ring alarm, widget, focus guard). The only copy
changed is what moved or was trimmed: the onboarding goals card says goals
are in the Goals tab, the "still on?" line is shorter, and screen
subtitles were removed.

## Alternatives considered

- **Keep the light paper theme with an indigo accent** (this ADR's first
  version). Rejected after review: the owner prefers black, orange and
  white, and it carried more borders and tints than a quick glance needs.
- **White labels on orange buttons.** Rejected: 2.8:1, below AA. A darker
  orange that passes with white (`#C2410C`) reads brown rather than the
  owner's orange.
- **Pure black dark mode (`#000000`).** Rejected: with off-white text the
  contrast is harsh, and dark-grey surfaces can't step up from it.
- **An in-app light/dark switch.** Not now: following the device covers
  the common case with no settings screen. The tokens allow adding one.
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
- "Now", "earlier" and "destructive" have distinct colours, and orange
  only ever means "the thing to act on".
- The app matches the phone's light/dark setting, with readable text in
  both.
- New screens get the same look by using the tokens and shared
  components; the HANDBOOK points there.
- Buttons and icon buttons meet the 44dp touch target.

### Negative

- Adds `@react-navigation/bottom-tabs` and `expo-system-ui` (and bumps
  `@react-navigation/native` to 7.5 within its existing `^7.3` range);
  `@react-navigation/native-stack` is removed.
- Styles are built by a hook, so a component that draws themed styles
  must call `useStyles()` (and `useTheme()` for inline colours) rather
  than import a static StyleSheet.
- The Android home-screen widget and the notification accent are native
  and don't follow dark mode yet.
- Chat is now a tab that stays mounted. To keep the old behaviour it
  reloads its history whenever the tab regains focus, and a new draft from
  the walkthrough still replaces the input. A half-typed message now
  survives switching tabs.

## References

- ADR-0025 (home-screen focus, no judgment colours), ADR-0028 (Today
  screen), ADR-0030 (web preview), ADR-0032 (onboarding).
- WCAG 2.2 contrast minimum (1.4.3); Material Design's dark theme
  guidance (`#121212` base surface).
- Structured, Tiimo, Sunsama, Things 3 and Todoist, as described above.
