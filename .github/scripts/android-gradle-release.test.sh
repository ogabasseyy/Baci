#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HELPER="$SCRIPT_DIR/android-gradle-release.sh"
INIT_SCRIPT="$SCRIPT_DIR/android-ccache.init.gradle"

TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TMP_ROOT"' EXIT

assert_contains() {
  local haystack="$1"
  local needle="$2"
  if ! grep -Fq -- "$needle" <<<"$haystack"; then
    echo "Expected to find: $needle" >&2
    echo "Actual output:" >&2
    echo "$haystack" >&2
    exit 1
  fi
}

assert_not_contains() {
  local haystack="$1"
  local needle="$2"
  if grep -Fq -- "$needle" <<<"$haystack"; then
    echo "Did not expect to find: $needle" >&2
    echo "Actual output:" >&2
    echo "$haystack" >&2
    exit 1
  fi
}

# 1. Rejects missing gradle task argument
if bash "$HELPER" 2>/dev/null; then
  echo "Expected missing gradle task to fail" >&2
  exit 1
fi

WORK="$TMP_ROOT/android"
BIN_DIR="$TMP_ROOT/bin"
mkdir -p "$WORK" "$BIN_DIR"

cat > "$WORK/gradlew" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$@" > "$TEST_GRADLE_ARGS_FILE"
EOF
chmod +x "$WORK/gradlew"

cat > "$BIN_DIR/custom-ccache" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" > "$TEST_CCACHE_LOG_FILE"
EOF
chmod +x "$BIN_DIR/custom-ccache"

cat > "$BIN_DIR/ccache" <<'EOF'
#!/usr/bin/env bash
printf 'path-ccache:%s\n' "$*" > "$TEST_CCACHE_LOG_FILE"
exit 1
EOF
chmod +x "$BIN_DIR/ccache"

# 2. Enabled ccache + default ABIs + explicit BACI_CCACHE_BIN
ARGS_FILE="$TMP_ROOT/args-enabled.txt"
CCACHE_LOG="$TMP_ROOT/ccache-enabled.txt"
(
  cd "$WORK"
  TEST_GRADLE_ARGS_FILE="$ARGS_FILE" \
  TEST_CCACHE_LOG_FILE="$CCACHE_LOG" \
  BACI_ANDROID_CCACHE=1 \
  BACI_CCACHE_BIN="$BIN_DIR/custom-ccache" \
  bash "$HELPER" app:bundleRelease
)

ENABLED_ARGS="$(cat "$ARGS_FILE")"
assert_contains "$ENABLED_ARGS" "app:bundleRelease"
assert_contains "$ENABLED_ARGS" "-PreactNativeArchitectures=armeabi-v7a,arm64-v8a"
assert_contains "$ENABLED_ARGS" "lintVitalRelease"
assert_contains "$ENABLED_ARGS" "lintVitalAnalyzeRelease"
assert_contains "$ENABLED_ARGS" "lintVitalReportRelease"
assert_contains "$ENABLED_ARGS" "--init-script"
assert_contains "$ENABLED_ARGS" "$INIT_SCRIPT"
assert_contains "$(cat "$CCACHE_LOG")" "--show-stats"

# 3. Disabled ccache + custom ABIs + fallback to PATH ccache (non-zero --show-stats ignored)
ARGS_FILE_OFF="$TMP_ROOT/args-disabled.txt"
CCACHE_LOG_OFF="$TMP_ROOT/ccache-disabled.txt"
(
  cd "$WORK"
  TEST_GRADLE_ARGS_FILE="$ARGS_FILE_OFF" \
  TEST_CCACHE_LOG_FILE="$CCACHE_LOG_OFF" \
  ANDROID_RELEASE_ABIS="arm64-v8a" \
  BACI_ANDROID_CCACHE=0 \
  BACI_CCACHE_BIN="$BIN_DIR/does-not-exist" \
  PATH="$BIN_DIR:$PATH" \
  bash "$HELPER" ":react-native:packages:react-native:ReactAndroid:assembleRelease"
)

DISABLED_ARGS="$(cat "$ARGS_FILE_OFF")"
assert_contains "$DISABLED_ARGS" ":react-native:packages:react-native:ReactAndroid:assembleRelease"
assert_contains "$DISABLED_ARGS" "-PreactNativeArchitectures=arm64-v8a"
assert_not_contains "$DISABLED_ARGS" "--init-script"
assert_contains "$(cat "$CCACHE_LOG_OFF")" "path-ccache:--show-stats"

echo "android-gradle-release.sh tests passed"
