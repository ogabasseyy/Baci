#!/usr/bin/env bash
set -euo pipefail

gradle_task="${1:-}"
if [ -z "$gradle_task" ]; then
  echo "::error::Usage: android-gradle-release.sh <gradle-task>" >&2
  exit 2
fi

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ANDROID_RELEASE_ABIS="${ANDROID_RELEASE_ABIS:-armeabi-v7a,arm64-v8a}"

GRADLE_ARGS=(
  "$gradle_task"
  "-PreactNativeArchitectures=$ANDROID_RELEASE_ABIS"
  -x lint
  -x lintVitalRelease
  -x lintVitalAnalyzeRelease
  -x lintVitalReportRelease
  -x test
  --configure-on-demand
  --build-cache
  --max-workers=2
  --no-daemon
  --stacktrace
)

CCACHE_INIT_SCRIPT="$script_dir/android-ccache.init.gradle"
if [ "${BACI_ANDROID_CCACHE:-}" = "1" ] && [ -f "$CCACHE_INIT_SCRIPT" ]; then
  GRADLE_ARGS+=(--init-script "$CCACHE_INIT_SCRIPT")
fi

./gradlew "${GRADLE_ARGS[@]}"

CCACHE_STATS_BIN="${BACI_CCACHE_BIN:-}"
if [ -z "$CCACHE_STATS_BIN" ] || [ ! -x "$CCACHE_STATS_BIN" ]; then
  CCACHE_STATS_BIN="$(command -v ccache || true)"
fi
if [ -n "$CCACHE_STATS_BIN" ]; then
  "$CCACHE_STATS_BIN" --show-stats || true
fi
