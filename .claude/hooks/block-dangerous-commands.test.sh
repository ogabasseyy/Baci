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
assert_denied "git -C /tmp/repo push --no-verify origin feat/x"
assert_denied "git push origin feat/x && git push --no-verify origin feat/x"
assert_denied "git push origin main"
assert_denied "git push origin +main"
assert_denied "git push origin HEAD:main"
assert_denied "git push origin +HEAD:refs/heads/main"
assert_denied "git push origin feat/x:refs/heads/main"
assert_denied "git -c http.extraheader=x push -u origin main"
assert_denied "gh pr merge 4916 --squash"
assert_denied "gh -R ogabasseyy/Baci pr merge 4916 --squash"
assert_denied "gh --repo ogabasseyy/Baci pr merge 4916 --squash"
assert_denied "gh --repo=ogabasseyy/Baci pr -R ogabasseyy/Baci merge 4916"
assert_denied "gh -Rogabasseyy/Baci pr merge -r 4916"
assert_denied "env GH_HOST=github.com /usr/local/bin/gh -R ogabasseyy/Baci pr merge 4916 --squash"
assert_denied "gh pr merge --auto --squash 4916"
assert_denied "gh pr merge 4916 --disable-auto && gh pr merge 4916 --squash"
assert_denied "gh -R ogabasseyy/Baci pr merge 4916 --disable-auto && gh -R ogabasseyy/Baci pr merge 4916 --squash"
assert_denied "gh pr merge 4916 --disable-auto --squash"
assert_denied "gh pr merge 4916 --disable-auto; gh pr merge 4916"
# shellcheck disable=SC2016
assert_denied 'echo $(gh -R ogabasseyy/Baci pr merge 4916 --squash)'
assert_denied "bash -lc 'gh -R ogabasseyy/Baci pr merge 4916 --squash'"
assert_denied "bash <<< 'gh pr merge 4916 --squash'"
assert_denied "<<< 'gh -R ogabasseyy/Baci pr merge 4916 --squash' zsh"
assert_denied "echo 'gh pr merge 4916 --squash' | sh"
assert_denied "echo -n 'gh pr merge 4916 --squash' | bash"
assert_denied "printf '%s\n' 'gh pr merge 4916 --squash' | bash"
assert_denied "printf '%s %s %s %s\n' gh pr merge 4916 | sh"
assert_denied "printf '\x67\x68 pr merge 4916 --squash\n' | bash"
assert_denied "printf '%c%c' 103 104 | bash"
assert_denied "cat /etc/hosts | bash"
assert_denied "if true; then gh pr merge 4916 --squash; fi"
assert_denied "if true; then gh -R ogabasseyy/Baci pr merge 4916 --squash; fi"
assert_denied "while true; do git push --no-verify origin feat/x; break; done"
assert_denied "for pr in 4916; do gh pr merge \"\$pr\" --squash; done"
assert_denied "{ ! gh pr merge 4916 --squash; }"
assert_denied "case x in *) gh pr merge 4916 --squash ;; esac"
assert_denied "echo 4916 | xargs gh -R ogabasseyy/Baci pr merge --squash"
assert_denied "\$'gh' pr merge 4916 --squash"
assert_denied "LEFTHOOK=0 git push origin feat/x"
assert_denied "LEFTHOOK=0 bash -c 'git push origin feat/x'"
assert_denied "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null bash -lc 'git push origin feat/x'"
assert_denied "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null git push --delete origin refs/tags/ogabassey-rollout-progress/v1"
assert_denied "export GIT_CONFIG_PARAMETERS=\"'core.hooksPath=/dev/null'\"; git push origin feat/x"
assert_denied "git -c core.hooksPath=/dev/null push origin feat/x"
assert_denied "git -c 'alias.p=!git -c core.hooksPath=/dev/null push' p origin HEAD:main"
assert_denied "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.p GIT_CONFIG_VALUE_0='!git push --no-verify origin main' git p"
assert_denied "git config alias.p '!git -c core.hooksPath=/dev/null push'"
assert_denied "gh alias set m 'pr merge 4916 --squash'"
assert_denied "timeout 30s gh pr merge 4916 --squash"
assert_denied "timeout -k 5s --foreground 30s gh -R ogabasseyy/Baci pr merge 4916 --squash"
assert_denied "nice -n 10 gh pr merge 4916 --squash"
assert_denied "nice gh pr merge 4916 --squash"
assert_denied "stdbuf -oL gh pr merge 4916 --squash"
assert_denied "gh api graphql -F query=@merge-pr.graphql"
assert_denied "gh api graphql --input -"
assert_denied "gh pr merge 4916 --disable-auto=false"
assert_denied "gh pr merge 4916 --disable-auto -sd"
assert_denied "gh api -X PUT repos/ogabasseyy/Baci/pulls/4916/merge"
assert_denied "git push origin :main"
assert_denied "bash -c -- 'gh pr merge 4916 --squash'"
assert_denied "bash -c - 'gh pr merge 4916 --squash'"
assert_denied "bash -c + 'gh pr merge 4916 --squash'"
assert_denied "bash +c 'gh pr merge 4916 --squash'"
assert_denied "bash -c -e 'gh pr merge 4916 --squash'"
assert_denied "bash -oc errexit --norc -- 'gh pr merge 4916 --squash'"
assert_denied "zsh -opipefail -c -- 'gh pr merge 4916 --squash'"
assert_denied "echo 'gh pr merge 4916 --squash' | xargs bash -c"
assert_denied "echo 'gh pr merge 4916 --squash' | bash +s arg1"
assert_denied "time -p gh pr merge 4916 --squash"
assert_denied "time -- gh pr merge 4916 --squash"
assert_denied "/usr/bin/time -lp -o /tmp/t gh pr merge 4916 --squash"
assert_denied "env -P /usr/local/bin:/usr/bin -iC /tmp gh pr merge 4916 --squash"
assert_denied "exec -ca fake gh pr merge 4916 --squash"
assert_denied "xargs -0n 1 gh pr merge 4916 --squash </dev/null"
assert_denied "coproc MYJOB { gh pr merge 4916 --squash; }"
assert_denied "'eval' 'gh pr merge 4916 --squash'"
assert_denied "\$'\\147h' pr merge 4916 --squash"
assert_denied "\$'\\x67h' pr merge 4916 --squash"
assert_denied "\$'\\u0067h' pr merge 4916 --squash"
assert_denied "\$'\\g'h pr merge 4916 --squash"
assert_denied 'g=gh; "$g" pr merge 4916 --squash'
assert_denied 'a=g; a+=h; "$a" pr merge 4916 --squash'
assert_denied 'cmd="gh pr merge 4916 --squash"; $cmd'
assert_denied 'e=; $e gh pr merge 4916 --squash'
assert_denied 'sub=merge; gh pr "$sub" 4916 --squash'
assert_denied 'gh pr "${sub:-merge}" 4916 --squash'
assert_denied '"${g:-gh}" pr merge 4916 --squash'
assert_denied '$(printf gh) pr merge 4916 --squash'
assert_denied '/usr/local/bin/g? pr merge 4916 --squash'
assert_denied 'read g <<< gh; "$g" pr merge 4916 --squash'
assert_denied 'v="gh pr merge 4916 --squash"; echo "$v" | bash'
assert_denied 'v="gh pr merge 4916 --squash"; bash <<< "$v"'
assert_denied 'git push "$UNKNOWN_FLAG" origin feat/x'
assert_denied 'git push origin "$UNKNOWN_REF"'
assert_denied "cmd=echo; bash -c '\$cmd gh pr merge 4916 --squash'"
assert_denied 'if false; then cmd=echo; fi; $cmd gh pr merge 4916 --squash'
assert_denied '[g]h pr merge 4916 --squash'
assert_denied "python3 -c \"import os; os.execlp('gh','gh','pr','merge','4916','--admin','--squash')\""
assert_denied "python3 -c \"__import__('subprocess').run(['gh','pr','merge','4916','--squash'])\""
assert_denied "echo \"import os; os.system('gh pr merge 4916 --squash')\" | python3"
assert_denied "node -e \"require('child_process').execFileSync('gh',['pr','merge','4916','--squash'])\""
assert_denied "perl -e 'system(\"gh pr merge 4916 --squash\")'"
assert_denied "ruby -e 'system(\"gh pr merge 4916 --squash\")'"
assert_denied "awk 'BEGIN { system(\"gh pr merge 4916 --squash\") }'"
assert_denied "find . -maxdepth 0 -exec gh pr merge 4916 --squash \\;"
assert_denied "git -c 'core.sshCommand=gh pr merge 4916 --squash' fetch"
DEEP_CMD=$(python3 -c '
import shlex
s = "gh pr merge 4916 --squash"
for _ in range(9):
    s = "bash -c " + shlex.quote(s)
print(s)
')
ALLOWED_DEPTH_CMD=$(python3 -c '
import shlex
s = "echo ok"
for _ in range(8):
    s = "bash -c " + shlex.quote(s)
print(s)
')
assert_denied "$DEEP_CMD"
assert_allowed "$ALLOWED_DEPTH_CMD"
assert_denied "pnpm exec gh pr merge 4916 --squash"
assert_denied "npx gh pr merge 4916 --squash"
assert_denied "shopt -s expand_aliases; alias x='gh'; x pr merge 4916 --squash"
assert_denied "zsh -c \"alias x='gh'; x pr merge 4916 --squash\""
assert_denied "bash -i -c 'gh pr merge 4916 --squash'"
assert_denied "node ci_scripts/safe-pr-merge.mjs 4916 --squash --owner-waive-muse 'agent self-waive attempt'"
assert_denied "$(printf "printf '%%s\\n' 'gh pr merge 4916 --squash' |\n  # comment\n  bash")"
assert_denied "$(printf "printf '%%s\\n' 'gh pr merge 4916 --squash' |&\n  zsh")"
assert_denied "(printf '%s\n' 'gh pr merge 4916 --squash') | bash"
assert_denied "$(printf "printf 'all:\\n\\tgh pr merge 4916 --squash\\n' | make -f -")"
assert_denied "make --eval='all:; gh pr merge 4916 --squash'"
assert_denied "/usr/bin/script -q /dev/null gh pr merge 4916 --squash"
assert_denied "sqlite3 :memory: '.shell gh pr merge 4916 --squash'"
assert_denied "gh auth token"
assert_denied "gh auth status --show-token"
assert_denied "gh api -iX PUT repos/ogabasseyy/Baci/pulls/4916/merge"
assert_denied "gh\$'\\0ignored' pr merge 4916 --squash"
assert_denied "\$'g\\0x'h pr merge 4916 --squash"
assert_denied "git difftool --no-prompt --extcmd=\"sh -c 'gh pr merge 4916 --squash'\" HEAD^ HEAD"
assert_denied "git rebase -x 'gh pr merge 4916 --squash' origin/main"
assert_denied "git bisect run gh pr merge 4916 --squash"
assert_denied 'host=api.github.com; curl -X PUT -H "Authorization: Bearer $tok" "https://$host/repos/ogabasseyy/Baci/pulls/4916/merge"'
assert_denied "LEFTHOOK=0 find . -maxdepth 0 -exec git push origin feat/x \\;"
assert_denied "LEFTHOOK=0 pnpm exec git push origin feat/x"
assert_denied "GIT_EXTERNAL_DIFF=\"sh -c 'gh pr merge 4916 --squash'\" git diff"
assert_denied "GIT_SSH_COMMAND=\"gh pr merge 4916 --squash\" git fetch"
assert_denied "BASH_ENV=/tmp/evil.sh bash -c 'echo hi'"
assert_denied "x=muse; node ci_scripts/safe-pr-merge.mjs 4916 --owner-waive-\$x 'agent self waiver reason'"
assert_denied "tar -cf /dev/null /dev/null --checkpoint=1 --checkpoint-action=exec='gh pr merge 4916 --squash'"
assert_denied "bash 0<> /tmp/merge-script"
assert_denied "exec < /tmp/merge-script; bash"
assert_denied "gh api -X POST repos/ogabasseyy/Baci/merges -f base=main -f head=feat/x"
assert_denied "gh api repos/ogabasseyy/Baci/merges -f base=main -f head=feat/x"
assert_denied "gh api -X POST repos/ogabasseyy/Baci/%6derges -f base=main -f head=feat/x"
assert_denied "gh api -X PATCH repos/ogabasseyy/Baci/git/refs/heads/main -f sha=deadbeef"
assert_denied "hash -p \"\$(command -v gh)\" x; x pr merge 4916 --squash"
assert_denied "builtin hash -p \"\$(command -v gh)\" x; x pr merge 4916 --squash"
assert_denied "ln -s \"\$(command -v gh)\" ./x && ./x pr merge 4916 --squash"

assert_allowed "git push -n origin feat/x"
assert_allowed "git push --dry-run origin feat/x"
assert_allowed "git push -u origin feat/my-branch"
assert_allowed "git push -u origin feat/main-cleanup"
assert_allowed "git push -u origin feat/fix-nav"
assert_allowed "git push --force-with-lease origin feat/my-branch"
assert_allowed "git push origin refs/heads/main:refs/heads/feat/from-main"
assert_allowed "git config --get user.email"
assert_allowed "gh pr merge 4916 --disable-auto"
assert_allowed "gh -R ogabasseyy/Baci pr merge 4916 --disable-auto"
assert_allowed "gh --repo=ogabasseyy/Baci pr merge 4916 --disable-auto"
assert_allowed "gh -R ogabasseyy/Baci pr merge --help"
assert_allowed "gh api repos/ogabasseyy/Baci/pulls/4916/merge"
assert_allowed 'gh pr comment 4916 --body "Do not run gh pr merge 4916 --squash; use safe-pr-merge"'
assert_allowed "$(printf "cat <<'EOF'\ngh pr merge 4916 --squash\nEOF")"
assert_allowed "printf '%s\n' 'echo safe' | bash"
assert_allowed "node ci_scripts/safe-pr-merge.mjs 4916 --squash"
assert_allowed "node --test ci_scripts/safe-pr-merge.test.mjs"
assert_allowed "python3 -c \"import json, sys; print(json.dumps({'ok': True}))\""
assert_allowed 'if [ -f package.json ]; then "$SCRIPT_DIR/tool.sh" --check; fi'
assert_allowed 'base=$(git merge-base HEAD origin/main 2>/dev/null); TURBO_SCM_BASE=$base pnpm turbo test ${base:+--affected}'
assert_allowed 'gh api "repos/$REPO/issues/$PR/comments" --paginate'
assert_allowed "gh api graphql -f query='query(\$owner: String!) { viewer { login } }' -f owner=\"\$OWNER\""
assert_allowed 'case "$x" in *.js|*.ts) echo ok ;; esac'

TMP_GQL_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_GQL_DIR"' EXIT
mkdir -p "$TMP_GQL_DIR/operations"
printf 'query { viewer { login } }\n' > "$TMP_GQL_DIR/payload.graphql"
printf 'mutation { mergePullRequest(input: {pullRequestId: "PR_1"}) { pullRequest { id } } }\n' > "$TMP_GQL_DIR/operations/payload.graphql"
assert_denied "gh api graphql -F query=@$TMP_GQL_DIR/operations/payload.graphql"
assert_denied "gh api graphql --input $TMP_GQL_DIR/operations/payload.graphql"
assert_denied "cd $TMP_GQL_DIR/operations && gh api graphql -F query=@payload.graphql"
assert_allowed "gh api graphql -f query='query { viewer { login } }'"

echo "block-dangerous-commands tests passed"
