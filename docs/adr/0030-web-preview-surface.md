# 0030: Web preview surface — the Expo app as a read-only browser demo on Vercel

- **Status:** Accepted
- **Date:** 2026-12-01
- **Deciders:** Tanmay Hatkar

## Context

ADR-0024 made `mobile/` the only client and removed the web SPA. That left
nothing to look at without an Android build in hand, and the repo's Vercel
integration, still pointed at the deleted `frontend/` folder, failed on
every PR and on `main`.

The Expo app already depends on `react-native-web`, and
`npx expo export --platform web` bundles it as a static site. The
Android-only pieces already no-op on web: notifications, the ring alarm
and the widget check `Platform.OS`, and the native modules ship `.web.ts`
stubs. Two things don't work in a browser:

1. **Sign-in.** Google OAuth deep-links back to `overwatch://auth`, which
   a browser tab can't receive. Real web sign-in would need a browser
   redirect target, CORS for each Vercel preview origin, and a token
   handoff that ADR-0024 deliberately removed.
2. **The date/time picker.** `@react-native-community/datetimepicker`
   has no web implementation.

## Decision

**Mobile stays the product. The web build is a preview surface: a
read-only demo with sample data, deployed by Vercel.** This amends
ADR-0024's "no web access": there is still no web client for real
accounts.

1. **Static export on Vercel.** `mobile/vercel.json` runs
   `npm run build:web` (`expo export --platform web`) and serves `dist/`
   as a single-page app. The Vercel project's Root Directory is `mobile`.
   Every PR gets a preview URL, and `main` gets the production one.
2. **Preview mode, web only.** On web, the login screen offers "Explore
   the preview" in place of Google sign-in. `startPreview()` refuses to
   run unless `Platform.OS === 'web'`, so a native build can't enter it.
3. **No network in preview.** While the preview runs, `apiFetch` answers
   every call from an in-memory `PreviewBackend` seeded with a realistic
   sample day (`src/preview/sampleData.js`, timed relative to now). No
   request reaches the backend and no stored token is read. Changes made
   in the preview live in memory only and are lost on reload. Chat gives a
   fixed reply saying it can't act in the preview.
4. **Always labelled.** A banner above every screen says "Preview · sample
   data, nothing is saved" and has an "Exit preview" button.
5. **Native-only features degrade with a short note.** The date/time
   picker and the focus guard say they live in the Android app.
   Reminders, ring alarms and the widget already no-op on web.

## Alternatives considered

- **Real Google sign-in on web.** Rejected for now. It needs backend
  changes: a web redirect target, CORS for per-PR preview origins, and a
  token handoff that isn't a deep link. That would reopen the browser auth
  path ADR-0024 closed, all for a demo surface.
- **Point the web build at the production API, signed out.** Rejected.
  Every screen needs a user, so a signed-out preview shows nothing.
- **Rebuild a separate web client.** Rejected. That is exactly the
  duplication ADR-0024 removed, and the owner only needs to see the app.
- **Disconnect Vercel.** Rejected. A preview link on every PR is the
  cheapest way to see a change without building an APK.

## Consequences

### Positive

- Anyone with the link can see the real screens (Today, chat, goals,
  brief, reflection) in a browser, on every PR.
- The Vercel check on PRs goes green instead of failing on a missing
  folder.
- No backend or auth change. The preview can't touch real data.

### Negative

- The sample data must track response shapes by hand. If the API grows a
  field the screens need, `sampleData.js` has to follow.
- The preview's chat is canned, so it can't show the real AI capture.
- Web-specific layout bugs can now be seen publicly. They don't affect
  Android.

## References

- ADR-0024 — mobile-only client (amended here: web is a preview, not a client)
- ADR-0020, ADR-0019 — widget and ring alarm (native-only, no-op on web)
- ADR-0029 — focus rules (the guard runs on device)
- Expo static web export: https://docs.expo.dev/versions/v57.0.0/
