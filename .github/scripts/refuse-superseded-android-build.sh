#!/usr/bin/env bash
set -euo pipefail

if [[ $# == 0 ]]; then
  # Called only for main pushes; tag and manually selected releases keep their
  # existing behavior. Recheck after acquiring the shared VPS resource queue.
  if [[ -n "${GITHUB_TOKEN:-}" ]]; then
    auth_header="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GITHUB_TOKEN" | base64 | tr -d '\r\n')"
    current_main_sha="$(
      GIT_CONFIG_COUNT=1 \
      GIT_CONFIG_KEY_0="http.https://github.com/.extraheader" \
      GIT_CONFIG_VALUE_0="$auth_header" \
      git ls-remote origin refs/heads/main | cut -f1
    )"
  else
    current_main_sha="$(git ls-remote origin refs/heads/main | cut -f1)"
  fi
  if [[ ! "$current_main_sha" =~ ^[a-f0-9]{40}$ ]]; then
    echo '::error::Unable to determine current main HEAD before Android build'
    exit 1
  fi
  if [[ "${GITHUB_SHA:?GITHUB_SHA is required}" != "$current_main_sha" ]]; then
    echo '::error::Superseded main release: refusing expensive Android build; use the current main release.'
    exit 1
  fi
  exit 0
fi

phase="${1:?Expected build or upload}"
if [[ "$phase" != build && "$phase" != upload ]]; then
  echo '::error::Expected build or upload for the Admin Android release guard' >&2
  exit 1
fi

release_sha="${GITHUB_SHA:?GITHUB_SHA is required}"
if [[ ! "$release_sha" =~ ^[a-f0-9]{40}$ || "$(git rev-parse HEAD)" != "$release_sha" ]]; then
  echo '::error::The checkout does not match the Admin Android release commit' >&2
  exit 1
fi

# Keep these Git pathspecs aligned with the workflow's main push paths.
release_inputs=(
  apps/mobile-admin
  packages/shared
  packages/tiktok-business
  package.json
  pnpm-workspace.yaml
  pnpm-lock.yaml
  .npmrc
  .nvmrc
  tsconfig.json
  patches
  .github/actions/setup-pnpm-store
  .github/actions/pnpm-install-cached
  .github/workflows/android-release.yml
  .github/workflows/admin-ota-gate.yml
  .github/scripts/admin-native-release-gate.mjs
  .github/scripts/admin-ota-manifest.mjs
  .github/scripts/admin-release-plan.mjs
  .github/scripts/publish-admin-ota.mjs
  .github/scripts/record-admin-native-fingerprint.mjs
  .github/scripts/android-ccache.init.gradle
  .github/scripts/android-gradle-release.sh
  .github/scripts/android-storefront-release.sh
  .github/scripts/expoAndroidGradleFixes.js
  .github/scripts/patch-hermes-gradle.mjs
  .github/scripts/pnpm-install-with-retry.sh
  .github/scripts/refuse-superseded-android-build.sh
)

git_auth=(git)
if [[ -n "${GITHUB_TOKEN:-}" ]]; then
  # Git invokes the credential helper later with the unmodified token.
  # shellcheck disable=SC2016
  git_auth+=(-c credential.helper= -c 'credential.helper=!f() { printf "username=x-access-token\npassword=%s\n" "$GITHUB_TOKEN"; }; f')
fi

# Fetch the branch tip and recent history in one snapshot. This runner starts
# with a shallow checkout, so only fetch older history if ancestry needs it.
"${git_auth[@]}" fetch --quiet --no-tags --filter=blob:none --depth=64 origin refs/heads/main
main_sha="$(git rev-parse --verify 'FETCH_HEAD^{commit}')"
if ! git merge-base --is-ancestor "$release_sha" "$main_sha"; then
  if [[ "$(git rev-parse --is-shallow-repository)" == true ]]; then
    "${git_auth[@]}" fetch --quiet --no-tags --filter=blob:none --unshallow origin refs/heads/main
    main_sha="$(git rev-parse --verify 'FETCH_HEAD^{commit}')"
  fi
  if ! git merge-base --is-ancestor "$release_sha" "$main_sha"; then
    echo '::error::The Admin Android release commit is outside main history' >&2
    exit 1
  fi
fi

# Use main's history rather than just the final tree. A newer Admin release
# can already exist even if a later commit restored the original files.
newer_release="$(git rev-list --first-parent --full-history -1 "$release_sha..$main_sha" -- "${release_inputs[@]}")"
if [[ -n "$newer_release" ]]; then
  message="A newer Admin Android release input change exists on main ($newer_release)."
  if [[ "$phase" == build ]]; then
    echo "::error::$message" >&2
    exit 1
  fi
  echo "::notice::$message"
  echo 'allow_upload=false' >> "${GITHUB_OUTPUT:?GITHUB_OUTPUT is required}"
elif [[ "$phase" == upload ]]; then
  echo 'allow_upload=true' >> "${GITHUB_OUTPUT:?GITHUB_OUTPUT is required}"
fi
