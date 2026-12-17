# 0035: Ship Hyperfocus as a sideloadable APK from CI at a stable GitHub release URL

- **Status:** Accepted
- **Date:** 2026-12-16
- **Deciders:** Tanmay Hatkar

## Context

The app could only be run by building it from source (`npx expo run:android`).
The developer wants to install it on their own phone, use it every day, and
pick up new builds without a laptop. The Vercel web preview (ADR-0030) uses
sample data and leaves out the native modules, so it can't be used for real.

Updates have to install over the old build: same package id, same signing
certificate, and a higher `versionCode`.

## Decision

- The installed app is named **Hyperfocus**, with applicationId
  `com.tanmayhatkar.hyperfocus` and deep-link scheme `hyperfocus://`
  (`hyperfocus://auth`, `hyperfocus://calendar`, also in the backend's
  redirects). This is set before the first build reaches a phone, so it never
  has to change: Android treats a new applicationId as a different app.
  Kotlin source namespaces (`expo.modules.*`) and the repo/backend names are
  unchanged.

- `.github/workflows/android-apk.yml` runs on every push to `main` (and on
  manual dispatch). It runs `expo prebuild` and Gradle `assembleRelease`, the
  same native path as `expo run:android`, so focus-guard, ring-alarm and the
  widget are included. It builds for arm64-v8a only.
- The APK is published as the asset `hyperfocus.apk` on a rolling `latest`
  prerelease. The `latest` tag is moved to the new commit each time, so
  `releases/download/latest/hyperfocus.apk` always serves the newest build.
- `versionCode` is the workflow run number.
- Builds are signed with a dedicated release keystore (PKCS12, alias
  `hyperfocus`, cert `CN=Hyperfocus`). It exists only in the repo's Actions secrets
  `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD` and
  `ANDROID_KEY_ALIAS`, and is never committed. Gradle's
  `android.injected.signing.*` properties replace the debug signing config
  that prebuild generates. A check step fails the build if the APK isn't
  signed with that key.
- Google sign-in needs nothing extra. It uses the backend's web OAuth
  redirect in the system browser (`/auth/google/login?native=1` →
  `hyperfocus://auth`), so no Android signing-certificate SHA-1 has to be
  registered in Google Cloud.

## Alternatives considered

- **EAS Build:** rejected because it needs an Expo account and token, adds a
  third-party build service, and has free-tier queues. Plain Gradle on
  GitHub runners is enough.
- **Play Store internal testing:** rejected for now because it needs a
  developer account, a listing and review. It is out of scope for a dogfood
  build.
- **Run artifacts only:** rejected because artifacts expire, need a GitHub
  login to download, and have no stable URL to open on a phone.
- **A config plugin that writes a release `signingConfig`:** this is more
  code than the injected properties for the same result. Worth revisiting if
  the build ever moves off Gradle's command line.

## Consequences

### Positive

- One stable link installs the real app and every later build.
- Release-pipeline changes are checked on their own PRs (build only, with no
  publish).

### Negative

- The signing key exists only in Actions secrets. If those secrets are lost
  or rotated, the next build has a new certificate. The phone then has to
  uninstall once before it can install again, and local app data is lost.
- The APK is public on a public repository. Anyone with the link can install
  it, though they still need a Google sign-in accepted by the backend.
- arm64 only. Older 32-bit phones and x86 emulators need a local build.

## References

- ADR-0030 (web preview), ADR-0034 (Android distraction guard)
- `mobile/src/lib/googleLogin.js`, `backend/app/routes/auth.py`
