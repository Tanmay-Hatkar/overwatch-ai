# 0048: One help flow for every Android phone

- **Status:** Accepted
- **Date:** 2026-12-29
- **Deciders:** Tanmay Hatkar

## Context

Many Android phones add their own limits on top of Android's: they hold back
screens opened from the background, stop apps that are swiped away, delay
alarms, or switch off sound and lock-screen notifications for new apps. The
user then sees a popup, guard, reminder or timer that doesn't work.

ADR-0047 found this on one phone, a Redmi K20 with MIUI 12, and answered with a
settings list shown only to phones of that brand, even when nothing was wrong.
The owner asked that the app not be built around one phone. A phone of any
other brand got little help for the same problems.

## Decision

This replaces point 6 of ADR-0047. The rest of ADR-0047 stands.

1. **Help depends on what Hyperfocus detected, never on the brand:** a popup
   that didn't appear, a guard that is switched on but not running, or an
   Accessibility switch the user can't turn on. Nothing shows while the guard
   is ready.
2. **Every phone gets general steps** with buttons to Android's own pages:
   App info (battery limits, and a force stop to clear a dead guard) and
   notifications (sound and lock screen).
3. **A maker's own settings are optional extras in one table**
   (`MAKER_SETTINGS` in `lib/phoneSettings.js`): "On your phone this is called
   ...", its path, and steps that exist only there. An entry needs a name and
   path seen on a real phone or in the maker's documentation, and says which.
   The only entry comes from the Redmi K20.
4. **The text the user reads names no brand.** Settings go by the names on the phone.
5. **Nothing else branches on brand.** The native module tries a maker's page
   first and falls back to Android's.
6. **Where Android reports that reminders, the must-do last call or the timer
   are off, silent or hidden on the lock screen, the help names which.**
   Otherwise it stays a step to check, because a maker's own switches may not
   show in what Android reports.

## Consequences

- Tested on one real phone and an emulator. On other makers' phones the general
  steps are untested, and a setting with an unusual name is only hinted at.
- Settings are no longer listed before something goes wrong, so a timer hidden
  on the lock screen by default is only explained once a popup was blocked or
  the guard stopped: a maker's own switch may hide it without Android
  reporting it.

## Alternatives considered

- **A page per maker:** guesses for phones nobody tested, and more to maintain.
- **General steps only:** the setting that mattered on the tested phone has a
  name nobody would find from a general description.

## References

- ADR-0034 (guard), ADR-0045 (timer), ADR-0047 (what the phone test found)
