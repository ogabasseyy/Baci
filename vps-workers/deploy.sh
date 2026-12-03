#!/usr/bin/env bash
# Deploy VPS workers to bassey@82.29.190.219 (usage: bash vps-workers/deploy.sh)
set -euo pipefail
WORKER_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/prepare-worker-release.sh
source "$WORKER_ROOT/lib/prepare-worker-release.sh"
# shellcheck source=lib/check-deploy-workflow-inflight.sh
source "$WORKER_ROOT/lib/check-deploy-workflow-inflight.sh"
# shellcheck source=lib/install-remediation-cron-transition.sh
source "$WORKER_ROOT/lib/install-remediation-cron-transition.sh"
# shellcheck source=lib/print-worker-env-reminder.sh
source "$WORKER_ROOT/lib/print-worker-env-reminder.sh"
# shellcheck source=lib/install-worker-services.sh
source "$WORKER_ROOT/lib/install-worker-services.sh"
VPS="bassey@82.29.190.219"
REMOTE_DIR="/home/bassey/baci-workers"
REMEDIATION_DISABLED_MARKER="/home/bassey/.config/baci/remediation.disabled"
APP_SHA=$(git rev-parse HEAD)
CODEX_REMEDIATOR_IMAGE="baci-codex-remediator:$APP_SHA"
# Exit protocol for the release coordinator: 42 means the live worker
# tree may be changed but unrecorded (rollback failed, or the rollback
# landed with unrecorded readers and a stuck barrier), so the
# coordinator must HOLD the release lock for reconciliation instead of
# auto-releasing it for a clean retry. Every other failure exits 1.
WORKER_UNRECONCILED_EXIT=42
if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "Refusing worker deployment from a dirty tracked checkout." >&2
  exit 1
fi
if [ -n "$(git ls-files --others --exclude-standard)" ]; then
  echo "Refusing worker deployment with untracked files." >&2
  exit 1
fi

# Fail fast when a production deploy is already in flight; the check
# runs again after the image build, before live cron is touched.
check_deploy_workflow_inflight

prepare_worker_release
REMEDIATION_STATE=$(ssh "$VPS" "if [ -e '$REMEDIATION_DISABLED_MARKER' ] || [ -L '$REMEDIATION_DISABLED_MARKER' ]; then printf disabled; else printf enabled; fi")
[[ "$REMEDIATION_STATE" == disabled || "$REMEDIATION_STATE" == enabled ]]
if [ "$REMEDIATION_STATE" = enabled ]; then
CODEX_CONTAINER_BIN=$(ssh "$VPS" "find /home/bassey/.local/lib/node_modules/@openai/codex/node_modules/@openai/codex-linux-x64/vendor -path '*/bin/codex' -type f -print -quit")
CODEX_READONLY_SECCOMP_PROFILE="$REMOTE_DIR/config/codex-readonly-seccomp.json"

if [ -z "$CODEX_CONTAINER_BIN" ]; then
  echo "Unable to resolve the native Codex binary on $VPS." >&2
  exit 1
fi

echo "==> Building isolated Codex remediator image"
ssh "$VPS" "docker build -f $STAGING_DIR/Dockerfile.codex-remediator -t $CODEX_REMEDIATOR_IMAGE $STAGING_DIR"
else
  CODEX_CONTAINER_BIN=''
  CODEX_READONLY_SECCOMP_PROFILE=''
  echo "==> Remediation disabled by operator; skipping its image build"
fi

# Final refusal BEFORE anything below mutates live state: staging and
# the image build take minutes, and a workflow that started in that
# window publishes off the pre-promote latch/SHA; flip-window runs are
# covered the other way (the overlap record refuses them at publish).
check_deploy_workflow_inflight

# Fail-closed overlap gate BEFORE the flip: write the overlap record
# listing runs in flight right now. If the record path is broken (auth,
# network, permissions), this bare call refuses under set -e before
# anything is mutated — a promote can never land that no workflow can
# see.
record_deploy_workflow_promote "$APP_SHA" pre

promote_worker_release

# Refresh the overlap record for the workflow's pre-publish overlap
# check (the other half of the serialization): runs that appeared
# during the promote must refuse to publish off their pre-promote
# latch/SHA read. If this refresh fails, the promotion is ROLLED BACK
# (no unrecorded tree may stay live) and the restore window is
# recorded: runs that started during the stalled refresh read the
# rolled-back candidate yet are absent from the pre-flip record, so
# without this second write their pre-publish check would pass.
record_deploy_workflow_promote "$APP_SHA" || {
  echo "Post-flip overlap record failed; rolling back the promotion so no unrecorded worker tree stays live." >&2
  if rollback_worker_release; then
    echo "Rollback complete; recording restore-window runs so the runs that read the rolled-back candidate refuse at publish." >&2
    if record_deploy_workflow_promote "$APP_SHA" restore; then
      echo "Restore-window record stands. Rerun deploy.sh once the record path works, then re-verify the latch." >&2
    else
      echo "RESTORE-WINDOW RECORD FAILED: the rollback landed but its readers are unrecorded and this deploy's promote barrier is stuck (blocking all publishes). Manually confirm no production deploy published off the rolled-back candidate reads, clear the stale barrier per the cutover runbook, then rerun deploy.sh." >&2
      exit "$WORKER_UNRECONCILED_EXIT"
    fi
  else
    echo "ROLLBACK FAILED: the live tree may be mixed and the promote is unrecorded. Follow the emergency rollback runbook NOW, then confirm no production deploy published off stale reads." >&2
    exit "$WORKER_UNRECONCILED_EXIT"
  fi
  exit 1
}
# The promote snapshot is no longer needed: the refresh landed, so no
# rollback can follow. (A crashed deploy's orphaned snapshot retires
# by age on later promotes.)
ssh "$VPS" "rm -rf '$STAGING_DIR.pre-promote-backup'"

# The cron transition runs AFTER the recorded promote (never before
# any live mutation can be refused): promote's quiesce therefore sees
# only legacy entries — candidate ticks cannot exist mid-promote — and
# the transition's own deploy lock plus per-job/global takes serialize
# it against everything else. Its candidates stage from STAGING_DIR
# (still present; cleanup runs on EXIT), so placement after the sync
# changes nothing it installs.
install_remediation_cron_transition

ssh "$VPS" "install -d -m 700 $REMOTE_DIR/locks && touch $REMOTE_DIR/locks/error-remediator-global.lock && chmod 600 $REMOTE_DIR/locks/error-remediator-global.lock"

install_worker_services
echo "==> Installing durable event-pipeline and quiz finalization user services"
ssh "$VPS" "bash $REMOTE_DIR/install-event-pipeline-services.sh $REMOTE_DIR && bash $REMOTE_DIR/install-quiz-finalization-service.sh $REMOTE_DIR"

echo "==> Installing crontab entries on VPS (idempotent)"
CRON_BLOCK_START="# >>> baci-workers >>>"
CRON_BLOCK_END="# <<< baci-workers <<<"
cat <<EOF | ssh "$VPS" "cat > $STAGING_DIR/crontab.fragment"
$CRON_BLOCK_START
0,30 * * * * flock -n $REMOTE_DIR/locks/push-receipts.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/push-receipts.mjs' >> $REMOTE_DIR/logs/push-receipts.log 2>&1
10 *   * * * flock -n $REMOTE_DIR/locks/cleanup-agentic-request-records.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/cleanup-agentic-request-records.mjs' >> $REMOTE_DIR/logs/cleanup-agentic-request-records.log 2>&1
0 0    * * * flock -n $REMOTE_DIR/locks/cleanup-push-tokens.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/cleanup-push-tokens.mjs' >> $REMOTE_DIR/logs/cleanup-push-tokens.log 2>&1
0 1    * * * flock -n $REMOTE_DIR/locks/cleanup-orders.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/run-web-cron.mjs /api/cron/cleanup-orders' >> $REMOTE_DIR/logs/cleanup-orders.log 2>&1
0 3    * * * flock -n $REMOTE_DIR/locks/cleanup-import-uploads.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/cleanup-import-uploads.mjs' >> $REMOTE_DIR/logs/cleanup-import-uploads.log 2>&1
12 *   * * * flock -n $REMOTE_DIR/locks/cleanup-legacy-expense-receipts.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/cleanup-legacy-expense-receipts.mjs' >> $REMOTE_DIR/logs/cleanup-legacy-expense-receipts.log 2>&1
18 *   * * * flock -n $REMOTE_DIR/locks/cleanup-private-expense-receipts.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/cleanup-private-expense-receipts.mjs' >> $REMOTE_DIR/logs/cleanup-private-expense-receipts.log 2>&1
20 3   * * * flock -n $REMOTE_DIR/locks/supabase-retention-cleanup.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/supabase-retention-cleanup.mjs' >> $REMOTE_DIR/logs/supabase-retention-cleanup.log 2>&1
40 3   * * * flock -n $REMOTE_DIR/locks/cleanup-remediation-storage.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/cleanup-remediation-storage.mjs' >> $REMOTE_DIR/logs/cleanup-remediation-storage.log 2>&1
0 5    * * * flock -n $REMOTE_DIR/locks/process-settlements.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/run-web-cron.mjs /api/cron/process-settlements' >> $REMOTE_DIR/logs/process-settlements.log 2>&1
*/5 *  * * * flock -n $REMOTE_DIR/locks/order-cancellation-side-effects.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=order-cancellation-side-effects && cd $REMOTE_DIR && timeout --signal=TERM --kill-after=30s 5m $REMOTE_DIR/bin/process-order-cancellation-side-effects.sh' >> $REMOTE_DIR/logs/order-cancellation-side-effects.log 2>&1
*/5 *  * * * flock -n $REMOTE_DIR/locks/reconcile-vtu-processing.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=vtu-processing-reconciliation && cd $REMOTE_DIR && timeout --signal=TERM --kill-after=30s 5m $REMOTE_DIR/bin/reconcile-vtu-processing.sh' >> $REMOTE_DIR/logs/reconcile-vtu-processing.log 2>&1
*/5 * * * * flock -n $REMOTE_DIR/locks/oxygen-callback-reconciliation.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=oxygen-callback-reconciliation && cd $REMOTE_DIR && timeout --signal=TERM --kill-after=30s 5m $REMOTE_DIR/bin/oxygen-callback-reconciliation.sh' >> $REMOTE_DIR/logs/oxygen-callback-reconciliation.log 2>&1
*/5 *  * * * flock -n $REMOTE_DIR/locks/merchant-signup-health.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=merchant-signup-health && cd $REMOTE_DIR && timeout --signal=TERM --kill-after=30s 2m $REMOTE_DIR/bin/merchant-signup-health.sh' >> $REMOTE_DIR/logs/merchant-signup-health.log 2>&1
*/5 *  * * * flock -n $REMOTE_DIR/locks/cart-notice-health.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=cart-notice-health && cd $REMOTE_DIR && timeout --signal=TERM --kill-after=30s 2m $REMOTE_DIR/bin/cart-notice-health.sh' >> $REMOTE_DIR/logs/cart-notice-health.log 2>&1
20 *   * * * flock -n $REMOTE_DIR/locks/reconcile-gateway-paid-orders.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/run-web-cron.mjs /api/cron/reconcile-gateway-paid-orders' >> $REMOTE_DIR/logs/reconcile-gateway-paid-orders.log 2>&1
# process-redvault-refunds stays unscheduled (manual CRON_SECRET route only) until restricted-role recovery approval.
* *    * * * flock -n $REMOTE_DIR/locks/petrock-reconcile.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=petrock-reconciliation && cd $REMOTE_DIR && timeout --signal=TERM --kill-after=30s 5m $REMOTE_DIR/bin/process-petrock-reconciliation.sh' >> $REMOTE_DIR/logs/petrock-reconcile.log 2>&1
*/5 *  * * * flock -n $REMOTE_DIR/locks/gigl-tracking.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=gigl-tracking && export GIGL_ENV_FILE_AUTHORITATIVE=1 && cd $REMOTE_DIR && timeout --signal=TERM --kill-after=30s 2m $REMOTE_DIR/bin/process-gigl-tracking.sh' >> $REMOTE_DIR/logs/gigl-tracking.log 2>&1
*/5 * * * * flock -n $REMOTE_DIR/locks/order-notifications.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=order-notifications && cd $REMOTE_DIR && timeout --signal=TERM --kill-after=30s 5m $REMOTE_DIR/bin/process-order-notifications.sh --batch-size=5' >> $REMOTE_DIR/logs/order-notifications.log 2>&1
*/2 * * * * flock -n $REMOTE_DIR/locks/cache-invalidations.lock bash -lc 'export CACHE_INVALIDATION_STATE_FILE=$REMOTE_DIR/state/cache-invalidations.json && cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/run-cache-invalidation-cron.mjs' >> $REMOTE_DIR/logs/cache-invalidations.log 2>&1
*/15 * * * * flock -n $REMOTE_DIR/locks/vercel-error-remediator.lock bash -lc 'export BACI_CODEX_DOCKER_IMAGE=$CODEX_REMEDIATOR_IMAGE BACI_CODEX_CONTAINER_BIN=$CODEX_CONTAINER_BIN BACI_CODEX_READONLY_SECCOMP_PROFILE=$CODEX_READONLY_SECCOMP_PROFILE && cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/vercel-error-remediator.mjs' >> $REMOTE_DIR/logs/vercel-error-remediator.log 2>&1
*/5 *  * * * flock -n $REMOTE_DIR/locks/sentry-mobile-error-remediator.lock bash -lc 'export BACI_CODEX_DOCKER_IMAGE=$CODEX_REMEDIATOR_IMAGE BACI_CODEX_CONTAINER_BIN=$CODEX_CONTAINER_BIN BACI_CODEX_READONLY_SECCOMP_PROFILE=$CODEX_READONLY_SECCOMP_PROFILE && cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/sentry-mobile-error-remediator.mjs' >> $REMOTE_DIR/logs/sentry-mobile-error-remediator.log 2>&1
7-59/15 * * * * flock -n $REMOTE_DIR/locks/posthog-error-remediator.lock bash -lc 'export BACI_CODEX_DOCKER_IMAGE=$CODEX_REMEDIATOR_IMAGE BACI_CODEX_CONTAINER_BIN=$CODEX_CONTAINER_BIN BACI_CODEX_READONLY_SECCOMP_PROFILE=$CODEX_READONLY_SECCOMP_PROFILE && cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/posthog-error-remediator.mjs' >> $REMOTE_DIR/logs/posthog-error-remediator.log 2>&1
22 4   * * * flock -n $REMOTE_DIR/locks/remediation-codex-canary.lock bash -lc 'export BACI_CODEX_DOCKER_IMAGE=$CODEX_REMEDIATOR_IMAGE BACI_CODEX_CONTAINER_BIN=$CODEX_CONTAINER_BIN BACI_CODEX_READONLY_SECCOMP_PROFILE=$CODEX_READONLY_SECCOMP_PROFILE && cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/remediation-codex-canary.mjs' >> $REMOTE_DIR/logs/remediation-codex-canary.log 2>&1
*/15 * * * * flock -n $REMOTE_DIR/locks/ollama-workload.lock flock -n $REMOTE_DIR/locks/agentic-commerce-health.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=agentic-commerce-health && cd $REMOTE_DIR && timeout --signal=TERM --kill-after=30s 5m $REMOTE_DIR/bin/agentic-commerce-health.sh' >> $REMOTE_DIR/logs/agentic-commerce-health.log 2>&1
0 */6  * * * flock -n $REMOTE_DIR/locks/inventory-push-alerts.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/run-web-cron.mjs /api/inventory/push-alerts' >> $REMOTE_DIR/logs/inventory-push-alerts.log 2>&1
*/5 *  * * * flock -n $REMOTE_DIR/locks/sync-jumia-orders.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=jumia-order-sync && cd $REMOTE_DIR && $REMOTE_DIR/bin/sync-jumia-orders.sh' >> $REMOTE_DIR/logs/sync-jumia-orders.log 2>&1
17 *   * * * flock -n $REMOTE_DIR/locks/process-import-jobs.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=import-jobs && cd $REMOTE_DIR && $REMOTE_DIR/bin/process-import-jobs.sh' >> $REMOTE_DIR/logs/process-import-jobs.log 2>&1
*/10 * * * * flock -n $REMOTE_DIR/locks/merchant-onboarding-emails.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=merchant-onboarding-emails && cd $REMOTE_DIR && $REMOTE_DIR/bin/process-merchant-onboarding-emails.sh' >> $REMOTE_DIR/logs/merchant-onboarding-emails.log 2>&1
*/10 * * * * flock -n $REMOTE_DIR/locks/ollama-workload.lock flock -n $REMOTE_DIR/locks/ai-storefront-jobs.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=ai-storefront-jobs && cd $REMOTE_DIR && $REMOTE_DIR/bin/process-ai-storefront-jobs.sh' >> $REMOTE_DIR/logs/ai-storefront-jobs.log 2>&1
* * * * * flock -n $REMOTE_DIR/locks/process-domain-events.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=event-pipeline && cd $REMOTE_DIR && $REMOTE_DIR/bin/process-domain-events.sh --once' >> $REMOTE_DIR/logs/process-domain-events.log 2>&1
* * * * * flock -n $REMOTE_DIR/locks/process-event-deliveries.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=event-pipeline && cd $REMOTE_DIR && $REMOTE_DIR/bin/process-event-deliveries.sh --once' >> $REMOTE_DIR/logs/process-event-deliveries.log 2>&1
0 2    * * * flock -n $REMOTE_DIR/locks/ai-jobs-worker.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/run-web-cron.mjs /api/ai-jobs/worker' >> $REMOTE_DIR/logs/ai-jobs-worker.log 2>&1
15 2   * * * flock -n $REMOTE_DIR/locks/sync-petrock-catalog.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/run-web-cron.mjs /api/cron/sync-petrock-catalog' >> $REMOTE_DIR/logs/sync-petrock-catalog.log 2>&1
0 6    * * * flock -n $REMOTE_DIR/locks/wallet-payouts.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/run-web-cron.mjs /api/cron/wallet-payouts' >> $REMOTE_DIR/logs/wallet-payouts.log 2>&1
* * * * * flock -n $REMOTE_DIR/locks/piggyvest-invoice-confirm.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/run-web-cron.mjs /api/cron/piggyvest-invoice-confirm' >> $REMOTE_DIR/logs/piggyvest-invoice-confirm.log 2>&1
*/5 *  * * * flock -n $REMOTE_DIR/locks/piggyvest-wallet-pay-drain.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/run-web-cron.mjs /api/cron/piggyvest-wallet-pay-drain' >> $REMOTE_DIR/logs/piggyvest-wallet-pay-drain.log 2>&1
*/5 * * * * flock -n $REMOTE_DIR/locks/piggyvest-degraded-health.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/run-web-cron.mjs /api/cron/piggyvest-degraded-health' >> $REMOTE_DIR/logs/piggyvest-degraded-health.log 2>&1
0 23  * * * flock -n $REMOTE_DIR/locks/piggyvest-daily-reconciliation.lock bash -lc 'cd $REMOTE_DIR && if $NODE_BIN $REMOTE_DIR/jobs/run-web-cron.mjs /api/cron/piggyvest-daily-reconciliation; then $NODE_BIN $REMOTE_DIR/jobs/run-web-cron.mjs /api/cron/piggyvest-goal-cancel-forfeit-sweep; else $NODE_BIN $REMOTE_DIR/jobs/run-web-cron.mjs /api/cron/piggyvest-goal-cancel-forfeit-sweep; false; fi' >> $REMOTE_DIR/logs/piggyvest-daily-reconciliation.log 2>&1
0 8    * * * flock -n $REMOTE_DIR/locks/alert-stuck-bnpl.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/run-web-cron.mjs /api/cron/alert-stuck-bnpl' >> $REMOTE_DIR/logs/alert-stuck-bnpl.log 2>&1
30 8   1 * * flock -n $REMOTE_DIR/locks/vtu-cashback-summaries.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/run-web-cron.mjs /api/cron/vtu-cashback-summaries' >> $REMOTE_DIR/logs/vtu-cashback-summaries.log 2>&1
*/15 * * * * flock -n $REMOTE_DIR/locks/publish-scheduled-posts.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=scheduled-post-publisher && cd $REMOTE_DIR && timeout --signal=TERM --kill-after=30s 5m $REMOTE_DIR/bin/publish-scheduled-posts.sh' >> $REMOTE_DIR/logs/publish-scheduled-posts.log 2>&1
0 10   * * * flock -n $REMOTE_DIR/locks/storefront-update-nudge.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/run-web-cron.mjs /api/cron/storefront-update-nudge' >> $REMOTE_DIR/logs/storefront-update-nudge.log 2>&1
30 9   * * * flock -n $REMOTE_DIR/locks/ios-live-build-sync.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/run-web-cron.mjs /api/cron/ios-live-build-sync' >> $REMOTE_DIR/logs/ios-live-build-sync.log 2>&1
45 9   * * * flock -n $REMOTE_DIR/locks/android-live-build-sync.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/run-web-cron.mjs /api/cron/android-live-build-sync' >> $REMOTE_DIR/logs/android-live-build-sync.log 2>&1
* * * * * flock -n $REMOTE_DIR/locks/piggyvest-webhook-capture-drain.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=piggyvest-webhook-capture-drain && cd $REMOTE_DIR && timeout --verbose --signal=TERM --kill-after=10s 50s $REMOTE_DIR/bin/process-piggyvest-webhook-capture-drain.sh --once' >> $REMOTE_DIR/logs/piggyvest-webhook-capture-drain.log 2>&1
* * * * * flock -n $REMOTE_DIR/locks/quiz-finalize.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=quiz-finalization && cd $REMOTE_DIR && timeout --signal=TERM --kill-after=5s 50s $REMOTE_DIR/bin/process-quiz-finalization.sh --once' >> $REMOTE_DIR/logs/quiz-finalize.log 2>&1
15 4   * * * flock -n $REMOTE_DIR/locks/sync-gigl-service-centres.lock bash -lc 'cd $REMOTE_DIR && $NODE_BIN $REMOTE_DIR/jobs/sync-gigl-service-centres.mjs' >> $REMOTE_DIR/logs/sync-gigl-service-centres.log 2>&1
*/10 * * * * flock -n $REMOTE_DIR/locks/purge-jumia-self-authorization-discoveries.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=purge-jumia-self-authorization-discoveries && cd $REMOTE_DIR && timeout --signal=TERM --kill-after=30s 2m $REMOTE_DIR/bin/purge-jumia-self-authorization-discoveries.sh' >> $REMOTE_DIR/logs/purge-jumia-self-authorization-discoveries.log 2>&1
11 *   * * * flock -n $REMOTE_DIR/locks/cleanup-checkout-shipping-recovery-previews.lock bash -lc 'export NODE_ENV=production && export BACI_WORKER_PROFILE=cleanup-checkout-shipping-recovery-previews && cd $REMOTE_DIR && timeout --signal=TERM --kill-after=30s 2m $REMOTE_DIR/bin/cleanup-checkout-shipping-recovery-previews.sh' >> $REMOTE_DIR/logs/cleanup-checkout-shipping-recovery-previews.log 2>&1
$CRON_BLOCK_END
EOF
# shellcheck disable=SC2029 # The quoted values intentionally become remote argv.
ssh "$VPS" "flock -x /tmp/baci-workers-deploy.lock bash -s -- '$STAGING_DIR/crontab.fragment' '$REMOTE_DIR' '$CRON_BLOCK_START' '$CRON_BLOCK_END' '$APP_SHA' '$REMEDIATION_STATE' '$REMEDIATION_DISABLED_MARKER'" <<'REMOTE_SH'
set -euo pipefail

fragment_path="$1"
remote_dir="$2"
cron_block_start="$3"
cron_block_end="$4"
expected_sha="${5:-}"
# The crontab carries this deployment's identity (the pinned remediator
# image tag): installing it after a concurrent promote would point live
# cron at this deployment's image under another deployment's marker.
# The deploy lock serializes with promotes; the marker check inside it
# refuses the stale write. Before ANY mutation (even mktemp/python).
# The fifth arg is optional for the emergency rollback, which
# anchor-extracts this block and invokes it with four args while
# holding the deploy lock itself across the whole restore (so the
# race this check guards cannot happen there) — and which must NOT
# be checked anyway, since the live marker still holds the
# pre-rollback SHA until the flip below the merge. A missing arg
# therefore skips the check loudly instead of tripping set -u.
if [ -z "$expected_sha" ]; then
  echo "No expected SHA supplied; skipping the live-marker check (manual rollback mode)." >&2
else
  live_sha="$(cat "$remote_dir/app-checkout.sha" 2>/dev/null || true)"
  if [ "$live_sha" != "$expected_sha" ]; then
    echo "Refusing crontab install: live worker ${live_sha:-<missing>} is not this deployment ($expected_sha); a concurrent promote superseded it. Rerun deploy.sh from current main." >&2
    exit 1
  fi
fi
tmp_file="$(mktemp /tmp/baci-crontab.XXXXXX)"

cleanup() {
  rm -f "$tmp_file"
}
trap cleanup EXIT

python3 - "$fragment_path" "$remote_dir" "$cron_block_start" "$cron_block_end" "${6:-enabled}" "${7:-}" > "$tmp_file" <<'PY'
import pathlib
import subprocess
import sys

fragment = pathlib.Path(sys.argv[1]).read_text(encoding='utf-8')
remote_dir = sys.argv[2]
block_start = sys.argv[3]
block_end = sys.argv[4]
disabled = pathlib.Path(sys.argv[6]) if sys.argv[6] else pathlib.Path(remote_dir).parent / '.config/baci/remediation.disabled'
is_disabled = disabled.exists() or disabled.is_symlink()
if sys.argv[5] == 'disabled' and not is_disabled:
    raise SystemExit('Remediation was re-enabled during deployment; rerun deploy.sh to prepare its image.')
if is_disabled:
    jobs = ('vercel-error-remediator.mjs', 'sentry-mobile-error-remediator.mjs',
            'posthog-error-remediator.mjs', 'remediation-codex-canary.mjs',
            'cleanup-remediation-storage.mjs')
    fragment = '\n'.join(line for line in fragment.splitlines()
                         if not any(f'{remote_dir}/jobs/{job}' in line for job in jobs))

existing = subprocess.run(
    ['crontab', '-l'],
    check=False,
    stdout=subprocess.PIPE,
    stderr=subprocess.DEVNULL,
    text=True,
)
lines = existing.stdout.splitlines() if existing.returncode == 0 else []
filtered = []
inside_block = False
for line in lines:
    if line.strip() == block_start:
        inside_block = True
        continue
    if line.strip() == block_end:
        inside_block = False
        continue
    if inside_block:
        continue

    stripped_line = line.lstrip()
    uses_current_worker_paths = (
        f'{remote_dir}/jobs/' in stripped_line
        or f'{remote_dir}/bin/' in stripped_line
    )
    uses_legacy_relative_worker_paths = (
        f'cd {remote_dir}' in stripped_line
        and (' jobs/' in stripped_line or ' bin/' in stripped_line)
    )
    is_baci_worker_command = (
        f'flock -n {remote_dir}/locks/' in stripped_line
        and (uses_current_worker_paths or uses_legacy_relative_worker_paths)
    )
    if is_baci_worker_command:
        continue
    filtered.append(line)

while filtered and not filtered[-1].strip():
    filtered.pop()

if filtered:
    print('\n'.join(filtered))
    print()
print(fragment.rstrip())
PY

if [ ! -s "$tmp_file" ]; then
  echo "Generated crontab is empty; refusing to install." >&2
  exit 1
fi

if ! grep -Fqx "$cron_block_start" "$tmp_file"; then
  echo "Missing start marker in generated crontab ($tmp_file); refusing to install." >&2
  exit 1
fi

if ! grep -Fqx "$cron_block_end" "$tmp_file"; then
  echo "Missing end marker in generated crontab ($tmp_file); refusing to install." >&2
  exit 1
fi

crontab "$tmp_file"
rm -f "$fragment_path"
REMOTE_SH

echo "==> Done."
print_worker_env_reminder "$REMOTE_DIR"
