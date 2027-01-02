#!/usr/bin/env bash
# Run the focus guard's pure-Kotlin unit tests (rules, nudge policy and
# content, plan codec, usage-log entries) on a plain JVM, without an Android SDK or a Gradle build.
#
# The Android/Gradle route also works after `expo prebuild`
# (./gradlew :focus-guard:testDebugUnitTest); this script is what CI runs.
#
# Usage: scripts/test-jvm.sh <libs-dir>
#   <libs-dir> must hold junit.jar, hamcrest.jar and json.jar; `kotlinc`
#   and `java` must be on PATH.
set -euo pipefail

LIBS="$(cd "${1:?usage: test-jvm.sh <libs-dir>}" && pwd)"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
MAIN="$HERE/android/src/main/java/expo/modules/focusguard"
TEST="$HERE/android/src/test/java/expo/modules/focusguard"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT

CP="$LIBS/junit.jar:$LIBS/hamcrest.jar:$LIBS/json.jar"

# Only the Android-free sources: the evaluator, the nudge policy and content,
# the codec, the usage-log entries (ADR-0036) and the drift count (ADR-0054).
kotlinc \
  "$MAIN/FocusRules.kt" "$MAIN/NudgePolicy.kt" "$MAIN/FocusConstants.kt" "$MAIN/FocusPlanCodec.kt" \
  "$MAIN/UsageEvents.kt" "$MAIN/NudgeContent.kt" "$MAIN/NudgeLaunchTracker.kt" \
  "$MAIN/SessionLog.kt" \
  "$TEST"/*.kt \
  -cp "$CP" -d "$OUT/classes" -nowarn

java -cp "$OUT/classes:$CP:$(dirname "$(command -v kotlinc)")/../lib/kotlin-stdlib.jar" \
  org.junit.runner.JUnitCore \
  expo.modules.focusguard.FocusRulesTest \
  expo.modules.focusguard.NudgeContentTest \
  expo.modules.focusguard.NudgePolicyTest \
  expo.modules.focusguard.NudgeLaunchTrackerTest \
  expo.modules.focusguard.FocusPlanCodecTest \
  expo.modules.focusguard.UsageEventsTest \
  expo.modules.focusguard.TimerBlockTest \
  expo.modules.focusguard.SessionBlockTest
