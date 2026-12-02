#!/usr/bin/env bash
set -euo pipefail

operation="${1:-}"
release_script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

case "$operation" in
  configure-gradle-home)
    if [[ "${RUNNER_TEMP:-}" != /*/_temp ]]; then
      echo "::error::Expected an absolute runner-owned _temp directory" >&2
      exit 1
    fi
    GRADLE_RELEASE_HOME="$(dirname "$RUNNER_TEMP")/gradle-user-home"
    umask 077
    mkdir -p "$GRADLE_RELEASE_HOME"
    chmod 700 "$GRADLE_RELEASE_HOME"
    printf 'GRADLE_USER_HOME=%s\n' "$GRADLE_RELEASE_HOME" >> "$GITHUB_ENV"
    ;;
  configure-ccache)
    if [[ "${RUNNER_TEMP:-}" != /*/_temp ]]; then
      echo "::error::Expected an absolute runner-owned _temp directory" >&2
      exit 1
    fi
    RUNNER_STATE_DIR="$(dirname "$RUNNER_TEMP")"
    CCACHE_RELEASE_DIR="$RUNNER_STATE_DIR/ccache"
    umask 077
    mkdir -p "$CCACHE_RELEASE_DIR"
    chmod 700 "$CCACHE_RELEASE_DIR"
    CCACHE_BIN="$(command -v ccache || true)"
    if [ -z "$CCACHE_BIN" ] && [ "$(uname -s)-$(uname -m)" = "Linux-x86_64" ]; then
      CCACHE_VERSION="4.14.4"
      CCACHE_SHA256="0bc8e7d2f7f23a9c31d824955d51e6b61eb4ffbe32ae2615696769d87c3a07a2"
      CCACHE_INSTALL_DIR="$RUNNER_STATE_DIR/ccache-bin/$CCACHE_VERSION"
      if [ ! -x "$CCACHE_INSTALL_DIR/ccache" ]; then
        CCACHE_TMP="$(mktemp -d "${RUNNER_TEMP}/ccache-install.XXXXXX")"
        if curl --fail --location --retry 3 --retry-all-errors \
          --connect-timeout 10 --max-time 60 \
          "https://github.com/ccache/ccache/releases/download/v${CCACHE_VERSION}/ccache-${CCACHE_VERSION}-linux-x86_64-musl-static.tar.gz" \
          --output "$CCACHE_TMP/ccache.tar.gz" &&
          printf '%s  %s\n' "$CCACHE_SHA256" "$CCACHE_TMP/ccache.tar.gz" | sha256sum --check &&
          tar -xzf "$CCACHE_TMP/ccache.tar.gz" --strip-components=1 -C "$CCACHE_TMP" &&
          [ -x "$CCACHE_TMP/ccache" ]; then
          mkdir -p "$CCACHE_INSTALL_DIR"
          mv "$CCACHE_TMP/ccache" "$CCACHE_INSTALL_DIR/ccache"
          chmod 755 "$CCACHE_INSTALL_DIR/ccache"
        else
          echo "::warning::ccache bootstrap unavailable; continuing without C++ compiler cache"
        fi
        rm -rf "$CCACHE_TMP"
      fi
      if [ -x "$CCACHE_INSTALL_DIR/ccache" ]; then
        echo "$CCACHE_INSTALL_DIR" >> "$GITHUB_PATH"
        CCACHE_BIN="$CCACHE_INSTALL_DIR/ccache"
      fi
    fi
    if [ -n "$CCACHE_BIN" ]; then
      {
        printf 'CCACHE_DIR=%s\n' "$CCACHE_RELEASE_DIR"
        printf 'CCACHE_BASEDIR=%s\n' "$RUNNER_STATE_DIR"
        printf 'CCACHE_NOHASHDIR=true\n'
        printf 'CCACHE_COMPILERCHECK=content\n'
        printf 'CCACHE_SLOPPINESS=file_macro,time_macros,include_file_mtime,include_file_ctime\n'
        printf 'CCACHE_MAXSIZE=10G\n'
        printf 'CCACHE_COMPRESS=true\n'
        printf 'BACI_HERMES_CCACHE=1\n'
      } >> "$GITHUB_ENV"
      "$CCACHE_BIN" --zero-stats >/dev/null 2>&1 || true
    fi
    ;;
  expose-posthog-cli)
    POSTHOG_CLI_BIN="$GITHUB_WORKSPACE/node_modules/.bin/posthog-cli"
    if [ ! -x "$POSTHOG_CLI_BIN" ]; then
      echo "::error::PostHog CLI is missing or not executable at $POSTHOG_CLI_BIN"
      exit 1
    fi
    dirname "$POSTHOG_CLI_BIN" >> "$GITHUB_PATH"
    ;;
  fix-hermes)
    HERMESC_SRC="$GITHUB_WORKSPACE/node_modules/hermes-compiler/hermesc"
    HERMESC_DST="$GITHUB_WORKSPACE/node_modules/react-native/sdks/hermesc"
    if [ -d "$HERMESC_SRC" ] && [ ! -e "$HERMESC_DST" ]; then
      ln -s "$HERMESC_SRC" "$HERMESC_DST"
      chmod +x "$HERMESC_DST/linux64-bin/hermesc" 2>/dev/null || true
    fi
    # GitHub renamed the Hermes archive's root from facebook-hermes-* to
    # meta-hermes-*. RN 0.86 only strips the former, leaving CMakeLists.txt
    # one directory too deep. Keep accepting both archive names.
    HERMES_GRADLE="$GITHUB_WORKSPACE/node_modules/react-native/ReactAndroid/hermes-engine/build.gradle.kts"
    node - "$HERMES_GRADLE" <<'NODE'
const fs = require('node:fs');
const file = process.argv[2];
const original = 'if (this.path.startsWith("facebook-hermes-")) {';
const updated = 'if (this.path.startsWith("facebook-hermes-") || this.path.startsWith("meta-hermes-")) {';
const ccacheAnchor = 'arguments("-DHERMESVM_HEAP_HV_MODE=HEAP_HV_PREFER32")';
const ccacheInjection = `${ccacheAnchor}\n        if (System.getenv("BACI_HERMES_CCACHE") == "1") {\n          arguments("-DCMAKE_C_COMPILER_LAUNCHER=ccache", "-DCMAKE_CXX_COMPILER_LAUNCHER=ccache")\n        }`;
const content = fs.readFileSync(file, 'utf8');
const count = (text) => content.split(text).length - 1;
const archivePatched = count(updated) === 1 && count(original) === 0;
if (!archivePatched && (count(original) !== 1 || count(updated) !== 0)) {
  throw new Error('Unexpected Hermes archive extraction rule');
}
let nextContent = archivePatched ? content : content.replace(original, updated);
if (
  !nextContent.includes('BACI_HERMES_CCACHE') &&
  nextContent.includes(ccacheAnchor)
) {
  nextContent = nextContent.replace(ccacheAnchor, ccacheInjection);
}
if (nextContent === content) process.exit(0);
// Replace the file atomically: pnpm may hard-link dependency files to its
// shared store, which must not be modified by this release-only workaround.
const temporary = `${file}.${process.pid}.tmp`;
let wroteTemporary = false;
try {
  fs.writeFileSync(temporary, nextContent, {
    mode: fs.statSync(file).mode & 0o777,
    flag: 'wx',
  });
  wroteTemporary = true;
  fs.renameSync(temporary, file);
  wroteTemporary = false;
} finally {
  if (wroteTemporary) fs.rmSync(temporary, { force: true });
}
NODE
    ;;
  link-cmdline-tools-latest)
    SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/.android/sdk}}"
    # React Native's hermes-engine build resolves sdkmanager only via
    # cmdline-tools/latest (or legacy tools/); setup-android installs a
    # versioned dir without the `latest` link, failing configuration with
    # "Could not find sdkmanager executable".
    if [ ! -x "$SDK/cmdline-tools/latest/bin/sdkmanager" ]; then
      # Select only an executable sdkmanager, ignoring anything nested under a
      # stale `latest` directory so a later cleanup cannot remove the chosen
      # candidate out from under the new link.
      CANDIDATE=""
      while IFS= read -r candidate_path; do
        if [ -x "$candidate_path" ]; then
          CANDIDATE="$candidate_path"
          break
        fi
      done < <(find "$SDK/cmdline-tools" -maxdepth 3 -path '*/latest/*' -prune -o -name sdkmanager -type f -print | sort)
      if [ -z "$CANDIDATE" ]; then
        echo "::error::No sdkmanager under $SDK/cmdline-tools" >&2
        exit 1
      fi
      LATEST="$SDK/cmdline-tools/latest"
      if [ -e "$LATEST" ] && [ ! -L "$LATEST" ]; then
        # A real directory here would swallow `ln -sfn` (the link lands inside
        # it) while the check below keeps failing, so remove the invalid
        # directory before linking. This branch only runs when `latest` has no
        # executable sdkmanager, so a valid installation is never removed.
        rm -rf "$LATEST"
      fi
      ln -sfn "$(dirname "$(dirname "$CANDIDATE")")" "$LATEST"
    fi
    test -x "$SDK/cmdline-tools/latest/bin/sdkmanager"
    ;;
  resolve-version)
    if [ "$GH_EVENT_NAME" = "workflow_dispatch" ] && [ -n "$VERSION_CODE_INPUT" ]; then
      VERSION_CODE="$VERSION_CODE_INPUT"
    elif [ "$GH_REF_TYPE" = "tag" ]; then
      VERSION_CODE="${GH_REF_NAME#v}"
      VERSION_CODE="${VERSION_CODE%-storefront}"
    else
      VERSION_CODE=$(( GH_RUN_NUMBER + VERSION_CODE_BASE ))
    fi

    if ! [[ "$VERSION_CODE" =~ ^[1-9][0-9]*$ ]]; then
      echo "::error::Invalid version code '$VERSION_CODE'. Use a positive integer (>=1)."
      exit 1
    fi
    if [ "$VERSION_CODE" -gt 2100000000 ]; then
      echo "::error::Invalid version code '$VERSION_CODE'. Must be a positive integer <= 2100000000."
      exit 1
    fi

    echo "VERSION_CODE=$VERSION_CODE" >> "$GITHUB_ENV"
    echo "version_code=$VERSION_CODE" >> "$GITHUB_OUTPUT"
    ;;
  fix-splash)
    STYLES="android/app/src/main/res/values/styles.xml"
    if [ -f "$STYLES" ] && grep -q "splashscreen_logo" "$STYLES"; then
      sed -i '/@drawable\/splashscreen_logo/d' "$STYLES"
      echo "Removed splashscreen_logo reference from styles.xml"
    fi
    ;;
  decode-keystore)
    if [ -z "$KEYSTORE_BASE64" ]; then
      echo "::error::ANDROID_STOREFRONT_KEYSTORE_BASE64 secret is empty or not set"
      exit 1
    fi
    KEYSTORE_PATH="$(mktemp "${RUNNER_TEMP}/storefront-release-keystore.XXXXXX")"
    umask 077
    echo "$KEYSTORE_BASE64" | base64 -d > "$KEYSTORE_PATH"
    chmod 600 "$KEYSTORE_PATH"
    echo "ANDROID_STOREFRONT_KEYSTORE_FILE=$KEYSTORE_PATH" >> "$GITHUB_ENV"
    ;;
  build-native|build)
    RELEASE_ABIS="${ANDROID_RELEASE_ABIS:-armeabi-v7a,arm64-v8a,x86,x86_64}"
    if [ "$operation" = build-native ]; then
      # Compile the included source build before the app's packaging budget.
      GRADLE_TASKS=":react-native:packages:react-native:ReactAndroid:assembleRelease :react-native:packages:react-native:ReactAndroid:hermes-engine:assembleRelease"
    else
      GRADLE_TASKS="app:bundleRelease"
    fi
    GRADLE_ARGS="$GRADLE_TASKS -PreactNativeArchitectures=$RELEASE_ABIS -x lint -x lintVitalAnalyzeRelease -x test --configure-on-demand --build-cache --max-workers=2 --no-daemon --stacktrace"
    # shellcheck disable=SC2086
    ./gradlew $GRADLE_ARGS
    if [ "$operation" = build-native ] && command -v ccache >/dev/null 2>&1; then
      ccache --show-stats || true
    fi
    if [ "$operation" = build ]; then
      release_bundle="app/build/outputs/bundle/release/app-release.aab"
      if [ ! -f "$release_bundle" ]; then
        echo "::error::Expected the release bundle at $release_bundle after app:bundleRelease" >&2
        exit 1
      fi
      node "$release_script_dir/android-native-library-check.mjs" "$release_bundle" --abis "$RELEASE_ABIS"
    fi
    ;;
  upload-guard)
    CURRENT_MAIN_SHA="$(git ls-remote origin refs/heads/main | cut -f1)"
    if [ -z "$CURRENT_MAIN_SHA" ]; then
      echo "::error::Unable to determine current main HEAD"
      exit 1
    fi

    if [ "${GITHUB_SHA}" = "$CURRENT_MAIN_SHA" ]; then
      echo "allow_upload=true" >> "$GITHUB_OUTPUT"
    else
      echo "allow_upload=false" >> "$GITHUB_OUTPUT"
      echo "Skipping Google Play upload because this run is not for the current main HEAD."
    fi
    ;;
  sync-update-gate)
    if [ -z "$VERCEL_TOKEN" ] || [ -z "$VERCEL_PROJECT_ID" ]; then
      echo "::warning::Vercel credentials missing — skipping update-gate sync"
      exit 0
    fi
    TEAM_QS=""
    if [ -n "$VERCEL_ORG_ID" ]; then TEAM_QS="&teamId=${VERCEL_ORG_ID}"; fi
    HTTP_CODE=$(curl -sS -o /tmp/vercel_env.json -w '%{http_code}' -X POST \
      "https://api.vercel.com/v10/projects/${VERCEL_PROJECT_ID}/env?upsert=true${TEAM_QS}" \
      -H "Authorization: Bearer ${VERCEL_TOKEN}" \
      -H "Content-Type: application/json" \
      -d "{\"key\":\"MOBILE_STOREFRONT_ANDROID_LATEST_BUILD\",\"value\":\"${VERSION_CODE}\",\"type\":\"encrypted\",\"target\":[\"production\"]}")
    if [ "$HTTP_CODE" -ge 200 ] && [ "$HTTP_CODE" -lt 300 ]; then
      echo "Synced MOBILE_STOREFRONT_ANDROID_LATEST_BUILD=${VERSION_CODE} (HTTP ${HTTP_CODE})"
    else
      echo "::warning::Vercel env sync failed (HTTP ${HTTP_CODE}): $(cat /tmp/vercel_env.json)"
    fi
    ;;
  reconcile-live-build)
    if [ -z "$CRON_SECRET" ]; then
      echo "::warning::CRON_SECRET is missing; skipping non-fatal storefront Android live-build gate reconciliation"
      exit 0
    fi

    if ! curl --fail-with-body --retry 3 --retry-all-errors --retry-delay 10 \
      --connect-timeout 10 \
      --max-time 60 \
      -H "Authorization: Bearer $CRON_SECRET" \
      "$ANDROID_LIVE_BUILD_SYNC_URL"; then
      echo "::warning::Storefront Android live-build gate reconciliation failed after Play upload; release remains published"
    fi
    ;;
  cleanup)
    rm -f "${ANDROID_STOREFRONT_KEYSTORE_FILE:-}"
    rm -f "apps/mobile-storefront/android/app/google-services.json"
    rm -f "apps/mobile-storefront/android/sentry.properties"
    ;;
  *)
    echo "::error::Unknown Android storefront release operation: $operation"
    exit 2
    ;;
esac
