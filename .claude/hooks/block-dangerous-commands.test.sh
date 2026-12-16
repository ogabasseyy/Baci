#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
HOOK="$SCRIPT_DIR/block-dangerous-commands.sh"

run_cmd() {
  local cmd="$1"
  jq -n --arg cmd "$cmd" '{"tool_input":{"command":$cmd}}' | bash "$HOOK"
}

assert_denied() {
  local cmd="$1" out
  out="$(run_cmd "$cmd")"
  if ! printf '%s' "$out" | jq -e '.hookSpecificOutput.permissionDecision == "deny"' >/dev/null 2>&1; then
    echo "FAIL: expected deny for command: $cmd (got: $out)" >&2
    exit 1
  fi
}

assert_allowed() {
  local cmd="$1" out
  out="$(run_cmd "$cmd")"
  if [ -n "$out" ] && printf '%s' "$out" | jq -e '.hookSpecificOutput.permissionDecision == "deny"' >/dev/null 2>&1; then
    echo "FAIL: expected allow for command: $cmd (got: $out)" >&2
    exit 1
  fi
}

assert_denied "git push --no-verify origin feat/x"
assert_denied "git push origin feat/x && git push --no-verify origin feat/x"
assert_denied "git push origin main"
assert_denied "git push origin HEAD:main"
assert_denied "git push origin feat/x:refs/heads/main"
assert_denied "gh pr merge 4916 --squash"
assert_denied "gh pr merge --auto --squash 4916"
assert_denied "gh pr merge 4916 --disable-auto && gh pr merge 4916 --squash"
assert_denied "gh pr merge 4916 --disable-auto; gh pr merge 4916"

assert_allowed "git push -n origin feat/x"
assert_allowed "git push --dry-run origin feat/x"
assert_allowed "git push -u origin feat/my-branch"
assert_allowed "git push -u origin feat/main-cleanup"
assert_allowed "git push -u origin feat/fix-nav"
assert_allowed "git push --force-with-lease origin feat/my-branch"
assert_allowed "gh pr merge 4916 --disable-auto"
assert_allowed "node ci_scripts/safe-pr-merge.mjs 4916 --squash"

echo "block-dangerous-commands tests passed"
