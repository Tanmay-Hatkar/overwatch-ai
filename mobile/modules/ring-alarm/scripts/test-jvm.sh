#!/usr/bin/env bash
# Run the alarms' pure-Kotlin unit tests (when one rings and goes quiet, storage format) on a
# plain JVM, without an Android SDK or a Gradle build (ADR-0050).
#
# Usage: scripts/test-jvm.sh <libs-dir>
#   <libs-dir> must hold junit.jar, hamcrest.jar and json.jar; `kotlinc`
#   and `java` must be on PATH.
set -euo pipefail

LIBS="$(cd "${1:?usage: test-jvm.sh <libs-dir>}" && pwd)"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
MAIN="$HERE/android/src/main/java/expo/modules/ringalarm"
TEST="$HERE/android/src/test/java/expo/modules/ringalarm"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT

CP="$LIBS/junit.jar:$LIBS/hamcrest.jar:$LIBS/json.jar"

# Only the Android-free sources.
kotlinc "$MAIN/AlarmPlan.kt" "$MAIN/AlarmCodec.kt" "$MAIN/AlarmServiceEnd.kt" "$TEST"/*.kt -cp "$CP" -d "$OUT/classes" -nowarn

java -cp "$OUT/classes:$CP:$(dirname "$(command -v kotlinc)")/../lib/kotlin-stdlib.jar" \
  org.junit.runner.JUnitCore expo.modules.ringalarm.AlarmPlanTest expo.modules.ringalarm.AlarmServiceEndTest
