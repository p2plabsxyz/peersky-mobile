#!/usr/bin/env bash
# Runs ./gradlew in the current folder with the arguments given, for CI.
# Maven Central and the Gradle plugin portal sometimes turn a runner away
# (429 Too Many Requests) or drop a download while Gradle resolves plugins
# and libraries, and the job failed before anything was compiled. Such a
# failure is tried again after a pause, three tries in all. Any other
# failure, such as a compile error, stops at once.
set -uo pipefail

pause="${GRADLE_RETRY_PAUSE:-60}"

log="$(mktemp)"
trap 'rm -f "$log"' EXIT

for attempt in 1 2 3; do
  if ./gradlew "$@" 2>&1 | tee "$log"; then
    exit 0
  fi
  if ! grep -q -E 'status code (429|5[0-9][0-9])|Could not (GET|HEAD) |Read timed out|Connection reset|Remote host terminated the handshake' "$log"; then
    exit 1
  fi
  if [ "$attempt" -lt 3 ]; then
    echo "Gradle could not download what it needs (try $attempt of 3), trying again in $pause seconds"
    sleep "$pause"
  fi
done

echo "Gradle could not download what it needs after 3 tries" >&2
exit 1
