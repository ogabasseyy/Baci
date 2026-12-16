#!/bin/sh
# Local pre-push ref protection (mirrors Main Branch Protection + immutable
# rollout tag ruleset 19797664 on GitHub Free private repositories).
#
# Reads Git's pre-push stdin protocol:
#   <local_ref> <local_sha> <remote_ref> <remote_sha>
set -eu

# Skip interactive terminal invocations (e.g. `lefthook run pre-push`) where no
# ref stream is piped on stdin.
if [ -t 0 ]; then
  exit 0
fi

remote="${1:-origin}"
default_branch="${2:-}"
if [ -z "$default_branch" ]; then
  remote_head=$(git symbolic-ref -q --short "refs/remotes/${remote}/HEAD" 2>/dev/null || true)
  default_branch="${remote_head#"${remote}/"}"
  if [ "$default_branch" = "$remote_head" ]; then
    default_branch=""
  fi
fi
if [ -z "$default_branch" ] && [ "${BACI_SKIP_PROTECT_REFS_LS_REMOTE:-0}" != "1" ]; then
  default_branch=$(
    GIT_TERMINAL_PROMPT=0 git -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=10 \
      ls-remote --symref "$remote" HEAD 2>/dev/null \
      | awk 'NR==1 && /^ref:/ { sub("^refs/heads/", "", $2); print $2; exit }' \
      || true
  )
fi

is_zero_sha() {
  case "$1" in
    *[!0]*) return 1 ;;
    ?*) return 0 ;;
    *) return 1 ;;
  esac
}

is_protected_branch() {
  case "$1" in
    refs/heads/main|refs/heads/master) return 0 ;;
  esac
  if [ -n "$default_branch" ] && [ "$1" = "refs/heads/$default_branch" ]; then
    return 0
  fi
  return 1
}

is_immutable_tag() {
  case "$1" in
    refs/tags/ogabassey-rollout-claim/*|refs/tags/ogabassey-rollout-progress/*|refs/tags/ogabassey-semantic-admission/*)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

fail=0
while IFS=' ' read -r local_ref local_sha remote_ref remote_sha || [ -n "${local_ref:-}" ]; do
  [ -z "${local_ref:-}" ] && continue

  if [ -z "${local_sha:-}" ] || [ -z "${remote_ref:-}" ] || [ -z "${remote_sha:-}" ]; then
    echo "❌ Malformed pre-push ref line; refusing push (fail-closed)." >&2
    exit 1
  fi

  if is_protected_branch "$remote_ref"; then
    echo "❌ Direct push or deletion targeting '$remote_ref' is blocked locally (branch protection)." >&2
    echo "   Push a feature branch and merge through a pull request via: node ci_scripts/safe-pr-merge.mjs <pr>" >&2
    fail=1
    continue
  fi

  if is_immutable_tag "$remote_ref"; then
    if is_zero_sha "$local_sha"; then
      echo "❌ Deletion of immutable protected tag '$remote_ref' is blocked locally." >&2
      fail=1
      continue
    fi
    if ! is_zero_sha "$remote_sha" && [ "$local_sha" != "$remote_sha" ]; then
      echo "❌ Overwriting existing immutable protected tag '$remote_ref' is blocked locally." >&2
      fail=1
      continue
    fi
  fi
done

exit "$fail"
