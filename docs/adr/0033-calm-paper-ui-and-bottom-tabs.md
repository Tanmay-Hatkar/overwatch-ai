# 0033: A calm black, orange and white look, light and dark, with a bottom tab bar

- **Status:** Accepted
- **Date:** 2026-12-02 (revised the same day after owner review of the preview,
  and again on 2026-12-04 to build the Google Stitch designs the owner picked)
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
like Black Orange white combo a lot". The second version kept the
structure and answered both points.

For round 3 the owner explored the screens in Google Stitch and chose one
design per screen ("let's make this one our main UI for now"): Today
"bold hero" (the style anchor, with its dark-mode version), Today
scrolled "sections", the "compact" add-task sheet, Chat "receipts", Goals
"ring list", Reflect "journal", Login "editorial" and the "three cards"
onboarding in its phone framing. They were built from Stitch's exported
HTML (spacing, radii, shadows, Plus Jakarta Sans) on the same palette, with
these changes the owner accepted: one tab bar and one header everywhere
(the mockups varied them, and used stock photos for the avatar); no
duplicate "Up next" row on Today; no weekly bar chart with empty days on
Reflect; swipe-to-complete, haptics and an animated countdown ring as
polish; no tab bar under sheets; real side margins; real bold headings;
and only features the app already has.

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
3. **Orange is the one accent, used for action and progress.** `#F97316`
   fills primary buttons, the selected tab pill, picked chips, and progress
   (the Now card's countdown ring, the day summary bar, goal rings), and
   marks the block in progress on the timeline. Everything else is black,
   white and warm greys: checked boxes, the user's chat bubbles and the
   Now card are near-black (inverted in dark mode).
   - Labels on an orange fill are near-black: white on `#F97316` is only
     2.8:1.
   - Orange text appears only in a darker shade (`accentText`, `#B43B0B`
     light / `#FB923C` dark), and only for small labels and icons, never
     for body text.
   - "From earlier" is a quiet warm grey, so it can't be mistaken for the
     orange "now"; red is only for destructive actions (ADR-0025's "no
     judgment colours").
4. **Simpler screens.** The rules applied everywhere (round 3 keeps them,
   with section cards in place of bare lists, see 10):
   - **Fewer borders and nested cards.** Todo rows are flat, Things-style,
     with no card around each one. Cards drop their borders and keep a
     soft shadow in light mode; in dark mode surfaces step up in lightness
     instead. The goal check-in, chat result tags and daily-note counts
     are no longer boxes inside boxes.
   - **One clear primary action per card.** The Now card has one
     full-width orange Done; "Move it" and "Talk it through" are quiet text
     actions under it. A goal card has one orange +1.
   - **No repeated labels.** Guard, reminder lead and repeat show as small
     labelled icons on a row instead of words like "Guarded" on every item.
   - **Shorter secondary text.** Screen subtitles and the daily-note
     shortcut's hint line are gone; section counts are plain numbers, not
     pills.
   - **Today reads at a glance:** greeting, a quiet link to the day's note,
     the Now card as an inverse panel (near-black in light mode, a dark
     orange-brown in dark mode), an "x of y done" summary, then the
     timeline with small dots on the rail.
5. **Tokens in one place.** `mobile/src/theme.js` holds both palettes
   (`themes.light`, `themes.dark`), a type scale (`type.display` …
   `type.caption`, nothing readable under 12), spacing, radii (cards 20–24,
   full-width buttons 14), per-scheme `elevation` shadows (cross-platform
   `boxShadow`; `section` and `hero` from the Stitch HTML), a serif for the
   daily notes, and `touchTarget = 44`. Components read colours with
   `useTheme()` and build styles with `makeStyles(({ color, elevation }) =>
   …)`, which creates each StyleSheet once per scheme.
   - **Plus Jakarta Sans** (`@expo-google-fonts/plus-jakarta-sans`, loaded
     in `App.js` before the first screen) in five weights. Android picks a
     custom font's weight by family name, not `fontWeight`, so styles use
     `...weight('700')`, which names the right file. Headings are 700–800.
6. **Shared components** in `mobile/src/components/`: `Button` (primary,
   inverse, secondary, ghost, danger, dangerGhost), `IconButton` (44dp,
   always labelled), `ScreenHeader` (account avatar, eyebrow, bold title,
   actions), `AccountAvatar` (the initial; tap for Sign out), `Sheet` (the
   bottom sheet the todo and goal editors share, with a close button),
   `ProgressRing` (an SVG ring that glides to a new value),
   `SwipeRow` (swipe right to mark done), `SegmentedControl` and
   `EmptyState`.
7. **Bottom tab bar** (`@react-navigation/bottom-tabs` with a tab bar of
   our own): **Today, Chat, Goals, Reflect**. The selected tab sits on an
   orange pill with a near-black icon and label, and its icon fills in.
   The bar hides while the Android keyboard is up. It replaces the native
   stack, which had nothing left to push.
8. **Briefing goes inside Reflect.** The Reflect tab holds the morning
   brief and the evening reflection behind a Morning/Evening switch. It
   opens on the morning brief from 5:00 until 15:00 and on the evening
   reflection otherwise (`dailyNoteFor` in `lib/focus.js`); the link under
   Today's greeting opens whichever fits the time. The notes are set in a
   serif on a plain card (Sunsama's ritual feel).
9. **The capture bar stays.** ADR-0025's capture-first bar floats above
   the tab bar as a pill ("Tell me what you'll do", with an orange arrow),
   with the manual `+` beside it.
10. **The Stitch designs, screen by screen (round 3).**
    - **One header and one tab bar.** Every tab has the same header: the
      account avatar (the user's initial, tap for Sign out; it moved off
      Today's right edge so every tab has it), then the bold title, with
      the date above it on Today. No stock photos.
    - **Today ("bold hero" + "sections").** The Now card is a dark panel
      with a "Guarded focus block" chip, a NOW / UP NEXT / STILL ON? badge,
      and for a running block a big orange ring counting down the time
      left; it animates to each new value. Under it, "2 of 5 done" with an
      orange bar over today's timeline, plus "1 hr 30 min focused" when
      guarded blocks were marked done: there is no record of time actually
      spent, so this counts their planned length. The design's swipeable
      "Up next" row is dropped (the Now card already shows what's next).
      Each section (Today's plan, Anytime today, From earlier, Coming up,
      Done) is a card; timeline rows show their times in a chip, and the
      block in progress has an orange chip and edge. Any row can be
      swiped right to mark it done or not done (borrowed from the
      "tracker" variant); the checkbox stays as the accessible control.
    - **Haptics.** Done on the Now card, a completing swipe and a goal's +1
      give a short buzz (`expo-haptics`; nothing on web).
    - **Add task ("compact").** A borderless title, "When?" chips (Anytime,
      Now, In 1 hr, Tonight at 8 PM, Tomorrow at 9 AM) above the exact
      date and time, length chips, the guard as a dark card that says what
      it will do ("Keep distracting apps closed until 8:30 PM"), and a
      full-width Save. Sheets are full-screen modals, so the tab bar never
      shows under them.
    - **Chat ("receipts").** Under a reply, a slim receipt with an orange
      edge says what changed: "Added: …" with the time and guard,
      "Updated: …", a new weekly goal, or logged progress with a small
      ring. Undo appears only where it is exact: deleting a todo chat
      just added. An update can't be reversed (the old values aren't
      returned), a new goal may have re-targeted an existing one, and
      undoing a goal log removes the week's latest log for that goal,
      which may not be the one chat wrote, so those get no Undo. Receipts
      exist only for replies received in this session; when the tab
      reloads history they are kept on the matching replies. Suggestion chips
      ("Plan my evening", "Log progress", "What's next?") over an empty
      composer only type the text in. The design's mic is left out: there
      is no voice input.
    - **Goals ("ring list").** A card with the week across all goals
      ("12 of 19 this week", a ring with the percentage, "1 of 3 goals
      reached"; extra logs past a target don't count toward the total),
      then each goal with its own ring and a big orange +1. A goal that
      reached its target gets a check in a full ring and a tinted edge.
      No streak badges (ADR-0026).
    - **Reflect ("journal").** The note is set large in a serif under a
      small orange label; the counts are tiles. The weekly bar chart is
      dropped: there is no per-day history to draw, and empty days must
      not read as failures. In the evening, "Still open" lists what's open
      today and from earlier (up to five), each with **Move to tomorrow**
      (same clock time, or 9 AM) and **Let it go**, which marks it
      abandoned after a confirm; both use the existing todo update.
      Repeating items are listed without those two choices: they roll
      forward on their own, and letting one go would end the series.
    - **Login ("editorial").** The wordmark, an orange gradient card
      quoting a plan ("I'll start prep at 2:30 today."), the headline
      "Plans you'll actually come back to.", one calm line, and a
      near-black "Sign in with Google" button with the Google logo.
    - **Onboarding ("three cards", phone framing).** The same four steps
      (ADR-0032) as full-screen cards, each with a small drawing made of
      the app's own pieces (a chat line becoming a block, the Now card, a
      goal ring, a reminder), progress dots and a big orange Next.

Contrast was measured (WCAG 2.x) for every pair used for readable text, and
`src/theme.contrast.test.js` keeps it at 4.5:1 or better in both themes.
Lowest pairs: light `textMuted` on the muted surface 4.80:1, `accentText`
on its tint 5.07:1, near-black on orange 6.24:1; dark `textMuted` on the
muted surface 5.30:1, `danger` on its tint 5.53:1. Body text is 15.8:1
(light) and 16.2:1 (dark). Round 3 adds the Now card's chips and ring well
(`nowRaised`: 13.5:1 and 8.2:1 light, 11.8:1 and 7.6:1 dark) and near-black
on the login gradient's light end (7.7:1 light, 8.3:1 dark).

Same data and same Android-only features (reminders, ring alarm, widget,
focus guard). Round 3 adds small client-side actions on existing
endpoints only: swipe to mark done, the "When?" quick picks, Undo on chat
receipts, Move to tomorrow and Let it go in Reflect, and the suggestion
chips. Copy that changed: the login headline and line, the onboarding goals
card saying goals are in the Goals tab, the shorter "still on?" line, the
capture bar's "Tell me what you'll do", and no screen subtitles.

## Alternatives considered

- **The other Stitch variant per screen** (ring card, tracker,
  chips-and-slider, chat cards, fitness grid, wrapped, minimal login,
  single-card onboarding). Not picked by the owner; the fitness grid's
  rings also left the orange-only palette.
- **The Stitch details with no backing data**: the mic, Undo on every
  action, a weekly bar chart, streak badges, focused time as measured
  time. Left out or reduced as described in 10.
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
- **A hand-rolled tab navigator.** Rejected: `@react-navigation/bottom-tabs`
  is the standard companion to the navigation library already used, and
  it handles routing, focus events and web. Only the bar itself is our
  own (round 3), because the default bar clipped the pill labels; it
  does its own safe-area padding and hides while the keyboard is up.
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
  `@react-navigation/native-stack` is removed. Round 3 adds `expo-font`,
  `@expo-google-fonts/plus-jakarta-sans`, `react-native-svg` and
  `expo-haptics`; the SVG and haptics modules are native, so the Android
  app needs a new build, not just a JS update.
- The fonts are bundled (about 0.5 MB for five weights), and the first
  screen waits for them to load.
- Styles are built by a hook, so a component that draws themed styles
  must call `useStyles()` (and `useTheme()` for inline colours) rather
  than import a static StyleSheet, and must set weights with `weight()`.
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
- The round-3 Google Stitch designs (project "Overwatch redesign round 3"),
  exported as HTML and PNG for each screen.
