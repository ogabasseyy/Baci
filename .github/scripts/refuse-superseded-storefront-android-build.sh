#!/usr/bin/env bash
set -euo pipefail

phase="${1:?Expected build or upload}"
if [[ "$phase" != build && "$phase" != upload ]]; then
  echo '::error::Expected build or upload for the Storefront Android release guard' >&2
  exit 1
fi

release_sha="${GITHUB_SHA:?GITHUB_SHA is required}"
if [[ ! "$release_sha" =~ ^[a-f0-9]{40}$ || "$(git rev-parse HEAD)" != "$release_sha" ]]; then
  echo '::error::The checkout does not match the Storefront Android release commit' >&2
  exit 1
fi

# Keep these Git pathspecs aligned with android-storefront-release.yml's main push paths.
storefront_release_inputs=(
  apps/mobile-storefront
  packages/shared
  package.json
  pnpm-workspace.yaml
  .npmrc
  patches
  pnpm-lock.yaml
)

git_auth=(git)
if [[ -n "${GITHUB_TOKEN:-}" ]]; then
  # Git invokes the credential helper later with the unmodified token.
  # shellcheck disable=SC2016
  git_auth+=(-c credential.helper= -c 'credential.helper=!f() { printf "username=x-access-token\npassword=%s\n" "$GITHUB_TOKEN"; }; f')
fi

# Fetch the branch tip and recent history in one snapshot.
"${git_auth[@]}" fetch --quiet --no-tags --filter=blob:none --depth=64 origin refs/heads/main
main_sha="$(git rev-parse --verify 'FETCH_HEAD^{commit}')"
if ! git merge-base --is-ancestor "$release_sha" "$main_sha"; then
  if [[ "$(git rev-parse --is-shallow-repository)" == true ]]; then
    "${git_auth[@]}" fetch --quiet --no-tags --filter=blob:none --unshallow origin refs/heads/main
    main_sha="$(git rev-parse --verify 'FETCH_HEAD^{commit}')"
  fi
  if ! git merge-base --is-ancestor "$release_sha" "$main_sha"; then
    echo '::error::The Storefront Android release commit is outside main history' >&2
    exit 1
  fi
fi

# Use main's history rather than just the final tree. A newer Storefront release
# can already exist even if a later commit restored the original files.
newer_release="$(git rev-list --first-parent --full-history -1 "$release_sha..$main_sha" -- "${storefront_release_inputs[@]}")"
if [[ -n "$newer_release" ]]; then
  message="A newer Storefront Android release input change exists on main ($newer_release)."
  if [[ "$phase" == build ]]; then
    echo "::error::$message" >&2
    exit 1
  fi
  echo "::notice::$message"
  echo 'allow_upload=false' >> "${GITHUB_OUTPUT:?GITHUB_OUTPUT is required}"
elif [[ "$phase" == upload ]]; then
  echo 'allow_upload=true' >> "${GITHUB_OUTPUT:?GITHUB_OUTPUT is required}"
fi
