#!/usr/bin/env bash
# Run the task nudges' pure-Kotlin unit tests (planner, ladder, copy, timer, session,
# codec, status flush, fetch order) on a plain JVM, without an Android SDK or a Gradle build.
#
# The Android/Gradle route also works after `expo prebuild`
# (./gradlew :task-nudges:testDebugUnitTest); this script is what CI runs.
#
# Usage: scripts/test-jvm.sh <libs-dir>
#   <libs-dir> must hold junit.jar, hamcrest.jar and json.jar; `kotlinc`
#   and `java` must be on PATH.
set -euo pipefail

LIBS="$(cd "${1:?usage: test-jvm.sh <libs-dir>}" && pwd)"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
MAIN="$HERE/android/src/main/java/expo/modules/tasknudges"
TEST="$HERE/android/src/test/java/expo/modules/tasknudges"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT

CP="$LIBS/junit.jar:$LIBS/hamcrest.jar:$LIBS/json.jar"

# Only the Android-free sources.
kotlinc \
  "$MAIN/NudgeModel.kt" "$MAIN/NudgeConstants.kt" "$MAIN/NudgePlanner.kt" "$MAIN/NudgeCopy.kt" \
  "$MAIN/TaskTimer.kt" "$MAIN/FocusSession.kt" "$MAIN/NudgeCodec.kt" "$MAIN/StatusFlush.kt" "$MAIN/FetchOrder.kt" \
  "$TEST"/*.kt \
  -cp "$CP" -d "$OUT/classes" -nowarn

java -cp "$OUT/classes:$CP:$(dirname "$(command -v kotlinc)")/../lib/kotlin-stdlib.jar" \
  org.junit.runner.JUnitCore \
  expo.modules.tasknudges.NudgePlannerTest \
  expo.modules.tasknudges.TaskTimerTest \
  expo.modules.tasknudges.FocusSessionTest \
  expo.modules.tasknudges.NudgeCopyAndCodecTest \
  expo.modules.tasknudges.StatusFlushTest \
  expo.modules.tasknudges.FetchOrderTest
