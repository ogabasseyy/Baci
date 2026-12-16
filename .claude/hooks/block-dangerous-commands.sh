#!/bin/bash
# PreToolUse hook: Blocks destructive shell commands
# Matcher: Bash
INPUT=$(cat)
COMMAND=$(echo "$INPUT" | jq -r '.tool_input.command // empty')

if [ -z "$COMMAND" ]; then
  exit 0
fi

COMMAND_LOWER=$(echo "$COMMAND" | tr '[:upper:]' '[:lower:]')

DANGEROUS_PATTERNS=(
  "rm -rf /"
  "rm -rf ~"
  "rm -rf \."
  "drop table"
  "drop database"
  "drop schema"
  "truncate "
  "> /dev/sda"
  "mkfs\."
  ":(){ :|:& };:"
  "chmod -R 777 /"
  "chmod 777 /"
  "git push.*--force.*main"
  "git push.*--force.*master"
  "git push.*-f.*main"
  "git push.*-f.*master"
  "git reset --hard"
  "git clean -fd"
  "git clean -f "
  "npx supabase db reset"
  "sudo "
  "eval "
  "shutdown "
  "reboot"
  "git add .env"
  "git add *.env"
)

matches_download_pipe_shell() {
  # Keep the detector behavior without embedding literal curl|bash signatures
  # in source, which Semgrep flags as a suspicious download-and-execute pattern.
  local download_re='(curl|wget)'
  local pipe_re='[|][[:space:]]*'
  local shell_re='(bash|sh)([[:space:]]|$)'

  printf '%s' "$COMMAND_LOWER" | grep -Eq "${download_re}.*${pipe_re}${shell_re}"
}

matches_git_push_bypass_or_main() {
  # Evaluate each sub-command independently: block `git push --no-verify` (note
  # `-n` on `git push` is `--dry-run`, so `-n` remains allowed) and block direct
  # pushes targeting main/master without false-positiving on branch names like
  # feat/main-cleanup.
  local segment
  while IFS= read -r segment; do
    if ! printf '%s' "$segment" | grep -Eq '(^|[[:space:]])git([[:space:]]+[^[:space:]]+)*[[:space:]]+push([[:space:]]|$)'; then
      continue
    fi
    if printf '%s' "$segment" | grep -Eq 'push([[:space:]]+.*)?[[:space:]]+--no-verify([[:space:]]|$)'; then
      return 0
    fi
    if printf '%s' "$segment" | grep -Eq 'push([[:space:]]+.*)?([[:space:]]|:)(refs/heads/)?(main|master)([[:space:]]|$)'; then
      return 0
    fi
  done < <(printf '%s\n' "$COMMAND_LOWER" | tr ';&|()`' '\n')
  return 1
}

matches_unguarded_gh_pr_merge() {
  # Evaluate each sub-command independently: allow `gh pr merge <pr> --disable-auto`
  # (required by AGENTS.md) only for that specific merge command, while blocking
  # any merge sub-command that lacks `--disable-auto`.
  local segment
  while IFS= read -r segment; do
    if ! printf '%s' "$segment" | grep -Eq '(^|[[:space:]])gh[[:space:]]+pr[[:space:]]+merge([[:space:]]|$)'; then
      continue
    fi
    if printf '%s' "$segment" | grep -Eq 'gh[[:space:]]+pr[[:space:]]+merge([[:space:]]+.*)?[[:space:]]+--disable-auto([[:space:]]|$)'; then
      continue
    fi
    return 0
  done < <(printf '%s\n' "$COMMAND_LOWER" | tr ';&|()`' '\n')
  return 1
}

deny_with_reason() {
  jq -n --arg reason "$1" '{
    "hookSpecificOutput": {
      "hookEventName": "PreToolUse",
      "permissionDecision": "deny",
      "permissionDecisionReason": $reason
    }
  }'
  exit 0
}

for pattern in "${DANGEROUS_PATTERNS[@]}"; do
  if echo "$COMMAND_LOWER" | grep -qi "$pattern"; then
    jq -n --arg reason "Command matches dangerous pattern '$pattern'. If the user needs this, they should run it manually." '{
      "hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": "deny",
        "permissionDecisionReason": $reason
      }
    }'
    exit 0
  fi
done

if matches_download_pipe_shell; then
  deny_with_reason "Command uses a download piped into a shell interpreter. If the user needs this, they should run it manually."
fi

if matches_git_push_bypass_or_main; then
  deny_with_reason "Direct pushes to main/master and git push --no-verify are blocked by local branch protection. Push a feature branch with hooks enabled and merge via PR."
fi

if matches_unguarded_gh_pr_merge; then
  deny_with_reason "Raw 'gh pr merge' is blocked on private GitHub Free so required checks, strict base sync, thread resolution, and Codex review are enforced locally. Run: node ci_scripts/safe-pr-merge.mjs <pr> --squash"
fi

exit 0
