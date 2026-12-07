#!/usr/bin/env bash
# Integration test for guidance.sh root-mirror deduplication and scoped retention.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
guid_tmp="$(mktemp -d)"
trap 'rm -rf "${guid_tmp}"' EXIT

git -C "${guid_tmp}" init -q
git -C "${guid_tmp}" config user.email "test@example.com"
git -C "${guid_tmp}" config user.name "Test"
mkdir -p "${guid_tmp}/.github" "${guid_tmp}/apps/web"
printf 'root-agents-body\n' > "${guid_tmp}/AGENTS.md"
printf 'root-claude-body\n' > "${guid_tmp}/CLAUDE.md"
printf 'root-copilot-body\n' > "${guid_tmp}/.github/copilot-instructions.md"
printf 'web-claude-body\n' > "${guid_tmp}/apps/web/CLAUDE.md"
git -C "${guid_tmp}" add -A
git -C "${guid_tmp}" -c core.hooksPath=/dev/null commit -q -m "base"
base_sha="$(git -C "${guid_tmp}" rev-parse HEAD)"

cat > "${guid_tmp}/muse-vars.env" <<EOF
MUSE_STOP=0
MUSE_BASE_REF=main
MUSE_DEFAULT_BRANCH=main
MUSE_BASE_AVAILABLE=true
MUSE_BASE_SHA_FULL=${base_sha}
EOF
printf '[{"filename":"apps/web/index.ts"}]\n' > "${guid_tmp}/muse-files.json"

(
  cd "${guid_tmp}" || exit
  export RUNNER_TEMP="${guid_tmp}"
  export SCRIPT_DIR
  bash "${SCRIPT_DIR}/guidance.sh"
)

guid_out="$(cat "${guid_tmp}/muse-guidance.md")"
if [[ "${guid_out}" != *"root-agents-body"* ]]; then
  echo "FAIL guidance-dedupes-root-mirrors: missing root AGENTS.md" >&2
  exit 1
fi
if [[ "${guid_out}" == *"root-claude-body"* || "${guid_out}" == *"root-copilot-body"* ]]; then
  echo "FAIL guidance-dedupes-root-mirrors: duplicate root mirror emitted" >&2
  exit 1
fi
if [[ "${guid_out}" != *"web-claude-body"* ]]; then
  echo "FAIL guidance-dedupes-root-mirrors: missing scoped apps/web/CLAUDE.md" >&2
  exit 1
fi
