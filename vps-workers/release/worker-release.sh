#!/usr/bin/env bash
# Builds and activates VPS worker releases as the dedicated `baci-worker`
# user. The deploy runner invokes it through sync-from-runner.sh with
# `sudo -n -u baci-worker`, so dependency lifecycle scripts and the worker
# runtime never share an OS identity with deployment credentials.
#
# Usage: worker-release.sh build <sha> | activate <sha> | rollback | status
#
# Provenance: the commit is fetched by this user from GitHub (read-only SSH
# deploy key when provisioned, else HTTPS) and must be on origin/main.
set -euo pipefail

ROOT="${BACI_WORKER_ROOT:-/srv/baci-worker}"
DEPLOY_KEY="${BACI_WORKER_SSH_KEY:-$ROOT/.ssh/id_ed25519}"
KNOWN_HOSTS="${BACI_WORKER_KNOWN_HOSTS:-$ROOT/.ssh/known_hosts}"
DEFAULT_ORIGIN="https://github.com/ogabasseyy/Baci.git"
[ ! -r "$DEPLOY_KEY" ] || DEFAULT_ORIGIN="git@github.com:ogabasseyy/Baci.git"
ORIGIN="${BACI_WORKER_ORIGIN:-$DEFAULT_ORIGIN}"
# Resolved from the sanitized worker PATH; preflight, cron and services share it.
NODE_BIN="${BACI_WORKER_NODE_BIN:-$(command -v node || true)}"
LOCK_WAIT="${BACI_WORKER_LOCK_WAIT_SECONDS:-180}"
REPO="$ROOT/repo.git"
RELEASES="$ROOT/releases"
WORKERS="$ROOT/baci-workers"
# Entries of the persistent worker directory that never come from a release.
PERSISTENT_ENTRIES=' .env logs locks state .gigl-capability-smoke-ok app-checkout.sha '
CRON_BLOCK_START='# >>> baci-workers >>>'
CRON_BLOCK_END='# <<< baci-workers <<<'
# Codex remediation needs Docker, which this unprivileged user must not have.
# (cleanup-remediation-storage stays: it also rotates every worker log.)
WORKER_UNITS=(
  baci-vercel-log-drain-receiver.service baci-ai-storefront-trigger.service
  baci-import-job-trigger.service baci-domain-event-router.service
  baci-event-delivery-worker.service baci-quiz-finalization.service
)
REMEDIATION_JOBS='vercel-error-remediator.mjs|sentry-mobile-error-remediator.mjs|posthog-error-remediator.mjs|remediation-codex-canary.mjs'

fail() {
  echo "worker-release: $*" >&2
  exit 1
}

require_sha() {
  [[ "${1:-}" =~ ^[0-9a-f]{40}$ ]] || fail "expected a lowercase 40-character commit SHA."
}

current_sha() {
  local target
  target="$(readlink "$ROOT/current" 2>/dev/null)" || return 1
  basename "$target"
}

fetch_commit() {
  local sha="$1" ssh_cmd="${GIT_SSH_COMMAND:-}" refspec='+refs/heads/main:refs/remotes/origin/main'
  if [ ! -d "$REPO" ]; then git init --quiet --bare "$REPO"; fi
  git -C "$REPO" remote set-url origin "$ORIGIN" 2>/dev/null || git -C "$REPO" remote add origin "$ORIGIN"
  if [ -z "$ssh_cmd" ] && [ -r "$DEPLOY_KEY" ]; then
    [ -r "$KNOWN_HOSTS" ] || fail "SSH deploy key exists at $DEPLOY_KEY, but $KNOWN_HOSTS is missing."
    printf -v ssh_cmd 'ssh -i %q -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=%q' "$DEPLOY_KEY" "$KNOWN_HOSTS"
  fi
  if [ -n "$ssh_cmd" ]; then
    GIT_SSH_COMMAND="$ssh_cmd" git -C "$REPO" fetch --quiet --no-tags origin "$refspec"
  else
    git -C "$REPO" fetch --quiet --no-tags origin "$refspec"
  fi
  git -C "$REPO" cat-file -e "$sha^{commit}" 2>/dev/null ||
    fail "commit $sha was not fetched from origin."
  git -C "$REPO" merge-base --is-ancestor "$sha" refs/remotes/origin/main ||
    fail "commit $sha is not on origin/main; refusing to build it."
}

build_release() {
  local sha="$1" release="$RELEASES/$1"
  if [ -f "$release/.complete" ]; then
    echo "worker-release: release $sha is already built."
    return 0
  fi
  fetch_commit "$sha"
  if [ -e "$release" ]; then
    git -C "$REPO" worktree remove --force "$release/app" 2>/dev/null || true
    rm -rf "$release"
  fi
  git -C "$REPO" worktree prune
  mkdir -p "$release"
  git -C "$REPO" worktree add --quiet --detach "$release/app" "$sha"
  [ "$(git -C "$release/app" rev-parse HEAD)" = "$sha" ] || fail "checkout does not match $sha."

  echo "worker-release: installing application dependencies for $sha"
  (cd "$release/app" && CI=true PUPPETEER_SKIP_DOWNLOAD=1 pnpm install --frozen-lockfile)
  # Mirrors run-web-script.sh: a hoisted install puts tsx at the workspace root.
  [ -x "$release/app/apps/web/node_modules/.bin/tsx" ] || [ -x "$release/app/node_modules/.bin/tsx" ] ||
    fail "tsx is missing after the install."

  cp -a "$release/app/vps-workers" "$release/workers"
  cp "$release/app/.github/scripts/gigl-dotenv.sh" "$release/workers/bin/gigl-dotenv.sh"
  printf '%s' "$sha" > "$release/workers/app-checkout.sha"
  # Node resolves symlinked entrypoints to their real path, and jobs load
  # `../.env` (and logs/state) relative to that file, so the release itself
  # must point at the persistent worker state.
  local name
  for name in $PERSISTENT_ENTRIES; do
    [ "$name" = app-checkout.sha ] || ln -sfn "$WORKERS/$name" "$release/workers/$name"
  done
  echo "worker-release: installing worker dependencies for $sha"
  (cd "$release/workers" && CI=true pnpm install --frozen-lockfile --prod)
  [ -z "$(git -C "$release/app" status --porcelain=v1 --untracked-files=no)" ] ||
    fail "dependency installation modified tracked files."
  touch "$release/.complete"
}

# Points every non-persistent worker entry through the `current` symlink,
# so a single rename switches code while logs, locks and state persist.
link_worker_entries() {
  local release="$1" entry name
  for entry in "$release/workers"/* "$release/workers"/.[!.]*; do
    [ -e "$entry" ] || continue
    name="$(basename "$entry")"
    case "$PERSISTENT_ENTRIES" in *" $name "*) continue ;; esac
    ln -sfn "../current/workers/$name" "$WORKERS/$name"
  done
  ln -sfn ../current/workers/app-checkout.sha "$WORKERS/app-checkout.sha"
  for entry in "$WORKERS"/* "$WORKERS"/.[!.]*; do
    if [ -L "$entry" ] && [ ! -e "$entry" ]; then rm -f "$entry"; fi
  done
}

switch_current() {
  local sha="$1"
  ln -sfn "releases/$sha" "$ROOT/current.next"
  mv -T "$ROOT/current.next" "$ROOT/current"
  ln -sfn current/app "$ROOT/app-live"
  link_worker_entries "$RELEASES/$sha"
}

render_crontab() {
  local deploy_script="$RELEASES/$1/workers/deploy.sh" block
  block="$(sed -n "/^\$CRON_BLOCK_START\$/,/^\$CRON_BLOCK_END\$/p" "$deploy_script")"
  if [ -z "$block" ]; then
    echo "worker-release: the worker schedule block is missing from deploy.sh." >&2
    return 1
  fi
  block="$(printf '%s\n' "$block" | grep -v -E "$REMEDIATION_JOBS" |
    sed -e "s|^\$CRON_BLOCK_START\$|$CRON_BLOCK_START|" -e "s|^\$CRON_BLOCK_END\$|$CRON_BLOCK_END|" \
      -e "s|\$REMOTE_DIR|$WORKERS|g" -e "s|\$NODE_BIN|$NODE_BIN|g")"
  if printf '%s\n' "$block" | grep -q -E '\$\{?[A-Z_]'; then
    echo "worker-release: the worker schedule has unresolved variables." >&2
    return 1
  fi
  printf '%s\n' "$block"
}

install_services() {
  local sha="$1" unit job description dir="$HOME/.config/systemd/user"
  mkdir -p "$dir" || return 1
  for unit in vercel-log-drain-receiver ai-storefront-trigger import-job-trigger; do
    case "$unit" in
      vercel-log-drain-receiver) job=vercel-log-drain-receiver; description='Vercel log drain receiver' ;;
      ai-storefront-trigger) job=ai-storefront-trigger-server; description='AI storefront trigger server' ;;
      import-job-trigger) job=import-job-trigger-server; description='import job trigger server' ;;
    esac
    cat > "$dir/baci-$unit.service" <<EOF || return 1
[Unit]
Description=Baci $description
After=network-online.target

[Service]
Type=simple
WorkingDirectory=$WORKERS
ExecStart=$NODE_BIN $WORKERS/jobs/$job.mjs
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
EOF
  done
  systemctl --user daemon-reload || return 1
  systemctl --user enable --quiet baci-vercel-log-drain-receiver.service \
    baci-ai-storefront-trigger.service baci-import-job-trigger.service || return 1
  bash "$RELEASES/$sha/workers/install-event-pipeline-services.sh" "$WORKERS" || return 1
  bash "$RELEASES/$sha/workers/install-quiz-finalization-service.sh" "$WORKERS" || return 1
  # Long-running services keep the release they started from until restarted.
  systemctl --user restart "${WORKER_UNITS[@]}"
}

install_schedule() {
  local sha="$1" rendered="$ROOT/state.crontab.next"
  render_crontab "$sha" > "$rendered" || return 1
  crontab "$rendered" || return 1
  # The deploy runner reads this copy; it cannot read another user's spool.
  mv -f "$rendered" "$WORKERS/state/installed-crontab"
}

preflight() {
  local candidate="$RELEASES/$1/workers/jobs/preflight-direct-web-workers.mjs"
  (cd "$WORKERS" && BACI_WORKER_ENV="$WORKERS/.env" "$NODE_BIN" "$candidate") >/dev/null
}

# A half-installed release must never stay live: return to the previous
# release with its schedule and services, or, on a first activation, remove
# everything so the caller can safely restore the legacy workers.
restore_after_failed_activation() {
  local failed="$1" previous="$2"
  # Re-running the live SHA: links are unchanged, the crontab swap is atomic,
  # and services run the same code, so keep the live runtime in place.
  if [ "$previous" = "$failed" ]; then return 0; fi
  if [ -n "$previous" ]; then
    switch_current "$previous"
    install_release_runtime "$previous"
    return
  fi
  crontab -r 2>/dev/null || true
  rm -f "$WORKERS/state/installed-crontab"
  systemctl --user disable --now "${WORKER_UNITS[@]}" 2>/dev/null || true
  rm -f "$ROOT/current" "$ROOT/app-live"
}

# Called from conditionals, where bash ignores errexit even in subshells, so
# every step in the install path returns its failure explicitly.
install_release_runtime() {
  install_schedule "$1" || return 1
  install_services "$1" || return 1
}

activate_release() {
  local sha="$1" verify="${2:-verify}" previous=""
  [ -f "$RELEASES/$sha/.complete" ] || fail "release $sha has not been built."
  [ -n "$NODE_BIN" ] && [ -x "$NODE_BIN" ] || fail "node is not on the worker PATH."
  # Rollback stays possible while GitHub is unreachable; it only selects
  # the release that was verified and live immediately before.
  if [ "$verify" = verify ]; then fetch_commit "$sha"; fi
  previous="$(current_sha || true)"
  # A re-run of an older workflow must not silently downgrade the workers;
  # going back is what `rollback` is for.
  if [ "$verify" = verify ] && [ -n "$previous" ] && [ "$previous" != "$sha" ] &&
    git -C "$REPO" merge-base --is-ancestor "$sha" "$previous" 2>/dev/null; then
    fail "$sha is older than the active release $previous; use rollback to go back."
  fi
  mkdir -p "$WORKERS/locks"
  exec 8>"$WORKERS/locks/gigl-tracking.lock"
  flock -w "$LOCK_WAIT" 8 || fail "timed out waiting for the GIGL tracking tick to finish."
  # Validate the candidate before launchers can resolve it through the live links.
  preflight "$sha" || fail "preflight failed for $sha; live release is unchanged."
  switch_current "$sha"
  flock -u 8
  if ! install_release_runtime "$sha"; then
    if restore_after_failed_activation "$sha" "$previous"; then
      fail "activation of $sha failed; restored ${previous:-the pre-release state}."
    fi
    fail "activation of $sha failed and restoring ${previous:-the pre-release state} also failed; repair manually."
  fi
  if [ -n "$previous" ] && [ "$previous" != "$sha" ]; then
    printf '%s\n' "$previous" > "$WORKERS/state/previous-release"
  fi
  # Reactivating the live SHA keeps the recorded rollback target.
  local keep="$previous"
  if [ -z "$keep" ] || [ "$keep" = "$sha" ]; then
    keep="$(cat "$WORKERS/state/previous-release" 2>/dev/null || true)"
  fi
  prune_releases "$sha" "$keep"
  echo "worker-release: activated $sha."
}

prune_releases() {
  local keep_current="$1" keep_previous="${2:-}" release name
  for release in "$RELEASES"/*; do
    [ -d "$release" ] || continue
    name="$(basename "$release")"
    if [ "$name" = "$keep_current" ] || [ "$name" = "$keep_previous" ]; then continue; fi
    git -C "$REPO" worktree remove --force "$release/app" 2>/dev/null || true
    rm -rf "$release"
  done
  git -C "$REPO" worktree prune
}

rollback_release() {
  local previous
  previous="$(cat "$WORKERS/state/previous-release" 2>/dev/null || true)"
  require_sha "$previous"
  activate_release "$previous" rollback
}

main() {
  local command="${1:-}"
  [ "$(id -un)" != root ] || fail "run this as the worker user, never as root."
  mkdir -p "$RELEASES" "$WORKERS/logs" "$WORKERS/locks" "$WORKERS/state"
  exec 9>"$WORKERS/locks/release.lock"
  flock -w "$LOCK_WAIT" 9 || fail "another worker release is in progress."
  case "$command" in
    build) require_sha "${2:-}"; build_release "$2" ;;
    activate) require_sha "${2:-}"; activate_release "$2" ;;
    rollback) rollback_release ;;
    status) current_sha || fail "no release is active." ;;
    *) fail "usage: worker-release.sh build <sha> | activate <sha> | rollback | status" ;;
  esac
}

main "$@"
