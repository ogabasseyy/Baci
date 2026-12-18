# VPS Workers

`deploy.sh` syncs only this `vps-workers` directory to
`/home/bassey/baci-workers` and installs the worker package with
`pnpm install --frozen-lockfile --prod`.

This package is intentionally installed outside the root pnpm workspace, so it
keeps its own `pnpm-lock.yaml` for frozen production installs.

The Jumia order sync, import queue, AI storefront generation, and GIGL tracking
wrappers do not run TypeScript from this production-only
worker install. They delegate to a separate full Baci monorepo checkout,
resolved from `BACI_REPO_DIR` or `/opt/baci/app`, via `bin/run-web-script.sh`.

## Configuring BACI_REPO_DIR

`BACI_REPO_DIR` points `bin/run-web-script.sh` at the full Baci checkout that
contains `apps/web`. If it is unset, the wrapper first tries `/opt/baci/app`.
The configured path must exist, be readable by the worker user, and contain the
expected monorepo files used by the wrapper.

Common configurations:

```bash
export BACI_REPO_DIR=/opt/baci/app
```

```ini
Environment=BACI_REPO_DIR=/opt/baci/app
```

```yaml
environment:
  BACI_REPO_DIR: /opt/baci/app
```

That full checkout must be installed with:

```bash
pnpm install --frozen-lockfile
```

The VPS wrappers run `apps/web/src/scripts/process-import-jobs.ts`,
`apps/web/src/scripts/sync-jumia-orders.ts`, and
`apps/web/src/scripts/process-ai-storefront-jobs.ts`,
and `apps/web/src/scripts/process-gigl-tracking.ts` directly through
the `tsx` runtime dependency in the full checkout, with no prior compilation
step.
That dependency is not part of the standalone `/home/bassey/baci-workers`
production-only install, so keep the separate `apps/web` checkout dependencies
installed before enabling these cron entries.

The web app only creates and updates Bumpa import job records in production.
Scheduled processing is owned by the VPS cron entry for
`bin/process-import-jobs.sh`; do not add a Vercel Function or Vercel Cron for
`/api/import-jobs/worker`.

Import processing can run longer and use more CPU or memory than a web request
should. Keeping it on the VPS isolates Bumpa imports from storefront traffic and
avoids Vercel Function execution limits.

`tsx` intentionally remains an `apps/web` production dependency while these
cron entrypoints execute TypeScript in production. Move it back to a
development-only dependency only after these scripts are compiled to JavaScript
and the wrappers are updated to run the compiled output.

## Environment Variables

Create `/home/bassey/baci-workers/.env` with the runtime secrets used by the
worker scripts:

```bash
touch /home/bassey/baci-workers/.env
chmod 600 /home/bassey/baci-workers/.env
```

```bash
NEXT_PUBLIC_SUPABASE_URL=...
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...
SUPABASE_JUMIA_CREDENTIAL_KEY=...
IMEI_IDENTIFIER_ENCRYPTION_KEY=...
PETROCK_API_TOKEN=...
PETROCK_API_BASE_URL=https://api.petrock.biz/api/reseller/v1
PETROCK_ENABLED=true
PETROCK_ENABLED_TIERS=blacklist
PETROCK_REMEDIATION_ENABLED=true
GIGL_BASE_URL=...
GIGL_EMAIL=...
GIGL_PASSWORD=...
GIGL_TRACKING_WORKER_TOKEN=...
QUIZ_PHASE=1a
QUIZ_PRODUCTION_APPROVED=false
# Required when QUIZ_PHASE=production:
QUIZ_RPC_SERVER_SECRET=...
QUIZ_DEVICE_HASH_PEPPER=...
EXPO_ACCESS_TOKEN=... # optional; authenticated Expo delivery when configured
JUMIA_CLIENT_ID=...
JUMIA_AUTHORIZATION_ENCRYPTION_KEY=...
BACI_WEB_BASE_URL=...
NEXT_PUBLIC_APP_URL=https://usebaci.com
# Same server-side credential as the web internal revalidation endpoint.
INTERNAL_API_SECRET=...
CRON_SECRET=...
OLLAMA_STOREFRONT_BASE_URL=http://localhost:11434
OLLAMA_STOREFRONT_MODEL=gemma4:e4b
OLLAMA_STOREFRONT_TIMEOUT_MS=90000
AI_STOREFRONT_GENERATION_ENABLED=false
AI_STOREFRONT_TRIGGER_SECRET=...
AI_STOREFRONT_TRIGGER_HOST=127.0.0.1
AI_STOREFRONT_TRIGGER_PORT=3917
IMPORT_JOB_TRIGGER_SECRET=...
IMPORT_JOB_TRIGGER_HOST=127.0.0.1
IMPORT_JOB_TRIGGER_PORT=3918
VERCEL_ERROR_LOG_PATH=/home/bassey/baci-workers/logs/vercel-drain.jsonl
BACI_REMEDIATION_OUTPUT_DIR=/home/bassey/baci-workers/logs/vercel-error-remediator
BACI_SENTRY_REMEDIATION_OUTPUT_DIR=/home/bassey/baci-workers/logs/sentry-mobile-error-remediator
BACI_POSTHOG_REMEDIATION_OUTPUT_DIR=/home/bassey/baci-workers/logs/posthog-error-remediator
BACI_POSTHOG_REMEDIATION_ENABLED=0
BACI_REMEDIATION_MIN_OCCURRENCES=2
BACI_REMEDIATION_AUTOFIX_ENABLED=0
BACI_REPO_DIR=/opt/baci/app
CI=true
PUPPETEER_SKIP_DOWNLOAD=1
BACI_REMEDIATION_WORKTREE_ROOT=/opt/baci/remediation-worktrees
BACI_REMEDIATION_NOTIFY_EMAILS=owner@example.com
SENTRY_REMEDIATION_AUTH_TOKEN=...
SENTRY_ORG=...
SENTRY_PROJECT=...
SENTRY_URL=https://sentry.io/
POSTHOG_REMEDIATION_HOST=https://eu.posthog.com
POSTHOG_REMEDIATION_PROJECT_ID=...
POSTHOG_REMEDIATION_PERSONAL_API_KEY=...
BACI_POSTHOG_REMEDIATION_MAX_PAGES=10
VERCEL_LOG_DRAIN_SECRET=...
VERCEL_LOG_DRAIN_RECEIVER_PORT=8787
VERCEL_ERROR_LOG_MAX_BYTES=33554432
VERCEL_ERROR_LOG_MAX_ROTATED_FILES=2
BACI_WORKER_LOG_MAX_BYTES=33554432
BACI_WORKER_LOG_MAX_ROTATED_FILES=2
BACI_REMEDIATION_ORPHAN_STORE_RETENTION_HOURS=24
IMPORT_JOB_RETENTION_DAYS=30
ANALYTICS_LOW_VALUE_RETENTION="30 days"
SUPABASE_CRON_LOG_RETENTION="14 days"
SUPABASE_PG_NET_RETENTION="1 day"
```

Do not commit this file or any `.env*` file to version control. Keep those
files covered by `.gitignore` and manage the values through the deployment
secret process.

See [ENVIRONMENT.md](./ENVIRONMENT.md) for the per-variable reference.

### Runtime Checks and Rotation

Worker startup should fail closed when required variables are missing or
invalid. At minimum, validate `NEXT_PUBLIC_SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, and the job-specific credentials
before work starts; log only the variable name and exit non-zero, never the
secret value.

`deploy.sh` runs `jobs/preflight-direct-web-workers.mjs` before installing the
crontab. The preflight checks the Supabase values, credential-free HTTPS web
and GIGL origins, the restricted GIGL tracking credential, Petrock
token/encryption-key/rollout flags, explicit quiz gates, the Quiz Worker origin and
publication key, and the two additional quiz production secrets. It prints only variable names and fixed validation
reasons, never values. Each direct TypeScript CLI repeats its essential
preflight at runtime so later configuration drift exits nonzero instead of
returning a successful skip.

Worker deployment also refuses a dirty local checkout, proves the restricted
GIGL token can execute its reviewed wrapper without claiming work, and requires the
configured `BACI_REPO_DIR` checkout on the VPS to be at the exact same Git SHA
as the deploying repository, with both direct scripts and `tsx` present. Update
and install that full checkout first; the crontab is not replaced when this
readback fails.

To rotate a secret, generate the replacement value, deploy the updated `.env`
through the deployment secret store, restart the affected worker process, verify
successful cron execution, then revoke the old value. Rotate server-only values
such as `SUPABASE_SERVICE_ROLE_KEY`, `EXPO_ACCESS_TOKEN`, and `CRON_SECRET`
immediately after suspected exposure and on the normal security cadence.

`jobs/run-web-cron.mjs` calls the retained CRON_SECRET-gated web cron endpoints
for web-owned scheduled work. Every request sends `Authorization: Bearer
$CRON_SECRET`; `/api/cron/process-settlements` uses `POST` and the others use
`GET`:

- `/api/ai-jobs/worker`
- `/api/cron/agentic-commerce-health`
- `/api/cron/cleanup-orders`
- `/api/cron/process-settlements`
- `/api/cron/publish-scheduled-posts`
- `/api/cron/drain-cache-invalidations`
- `/api/cron/vtu-cashback-summaries`
- `/api/cron/wallet-payouts`
- `/api/inventory/push-alerts`

Petrock reconciliation, GIGL tracking, and quiz finalization are deliberately
absent from this allowlist. Their schedules
invoke the matching `bin/process-*.sh` wrapper directly against the full Baci
checkout. The GIGL poller uses its restricted database role rather than the
Supabase service role. Petrock reconciliation and GIGL tracking do not send
`CRON_SECRET` or make HTTP calls to Web. The quiz finalizer runs publication and privacy checks
on the VPS using a dedicated Cloudflare publication key. Follow the
[Quiz Worker cutover](../docs/runbooks/quiz-edge-archive-retention.md#direct-vps-publication-and-privacy)
before activating a new release. Both scheduled modes avoid the Web quiz endpoint.
The GIGL tracking API route remains an
authenticated manual fallback, but Vercel Cron no longer schedules it. The
notification route remains on Vercel until its legacy admin-client graph is
capability-split. Removing the five-minute tracking schedule avoids 2,016
scheduled function executions per week. A nonzero exit is retained in the
matching persistent cron log, but no
verified pager transport is configured.

### Super Quiz go-live pushes

Delivery is off unless `QUIZ_GO_LIVE_PUSH_ENABLED=true` is present in the quiz
finalizer's worker environment. Apply the database migration and release the
storefront app version that handles `quiz_live` before enabling it. Use the
existing Expo project credential when required by that project. Enable delivery
and restart the existing quiz finalizer before creating the first launch you
intend to notify. Disable it and restart the same service to stop new claims.
Turning delivery off cannot recall a push Expo has already accepted.

The database queues new transitions to active, including scheduled promotions.
It does not backfill historical launches. The finalizer uses its existing event
watermark to wake push delivery and performs one recovery check per quiet
minute. Busy runs handle 50 dispatches per batch, with at least one second
between batches. On the minute fallback, each invocation drains one batch.
Expiry is the earlier of ten minutes after activation and the last entry time.
An interrupted or ambiguous send does not release its dispatch reservation,
because Expo could have accepted it already. Check the existing receipt
processing path for accepted tickets. The receipt poller shares a limit of
1,000 pending tickets every 30 minutes across quiz and transactional pushes.
Before enabling for a launch, verify available capacity after ordinary receipts
and outstanding pending tickets. Use separate receipt capacity before exceeding
that shared budget. Older storefront app builds can show the notification but
ignore its tap, so verify the supported client versions before broad delivery.

Merchant cancellation refund and email outbox work uses the trusted
`/api/cron/process-settlements?cancellationsOnly=true` mode every five minutes;
the full settlement run remains daily.

`jobs/cleanup-agentic-request-records.mjs` is a direct database maintenance
worker scheduled hourly at minute 10. It uses `SUPABASE_SERVICE_ROLE_KEY` only
on the VPS to remove request records more than one hour past `expires_at`, so
agent route latency does not depend on retention cleanup.

`CRON_SECRET` must never be committed to source. Inject it through environment
variables or the project's secret manager, keep it aligned between the VPS
worker and web deployment, and rotate it through the normal secret-management
process. No API keys, passwords, or tokens should be stored in repo files.

The two-minute `drain-cache-invalidations` sweep uses only the existing
`BACI_WEB_BASE_URL` and `CRON_SECRET` web-cron boundary. The Next route claims
transactional cache targets and enforces Next → Vercel → Cloudflare ordering.
Its `flock` schedule retains a two-minute discovery bound until a durable queue
wake signal exists. A known dead-letter state is persisted in
`state/cache-invalidations.json`, so repeated sweeps do not report the same
condition as a new alert while newly enqueued work is still discovered within
two minutes. The executable loads `vps-workers/.env` before invoking the web
cron. This cache drainer never receives Supabase service-role or Cloudflare
credentials.

`/api/ai-jobs/worker` is intentionally retained only for short legacy web-safe
jobs such as price list processing. Long `storefront_layout_generation` jobs
must run through `bin/process-ai-storefront-jobs.sh`, which talks to local
Ollama from the VPS checkout and processes one job per invocation.

`jobs/ai-storefront-trigger-server.mjs` is the event-driven entrypoint for
storefront generation. `deploy.sh` installs it as the
`baci-ai-storefront-trigger.service` user service. The web app calls it after a
`storefront_layout_generation` job is enqueued, using the matching
`AI_STOREFRONT_TRIGGER_URL` and `AI_STOREFRONT_TRIGGER_SECRET` values in the web
deployment. The cron entry remains as a 10-minute fallback sweep, not the
primary scheduler.

`jobs/import-job-trigger-server.mjs` is the event-driven entrypoint for Bumpa
CSV preview generation. `deploy.sh` installs it as the
`baci-import-job-trigger.service` user service. The web app calls it after an
upload is finalized, using the matching `IMPORT_JOB_TRIGGER_URL` and
`IMPORT_JOB_TRIGGER_SECRET` values in the web deployment. The listener starts
`bin/process-import-jobs.sh` under `process-import-jobs.lock` with
`IMPORT_JOB_TRIGGER_JOB_ID`, so it targets the finalized upload immediately.
The hourly cron entry remains as a fallback sweep for missed signals, not the
primary scheduler.

## Production Error Remediators

See [REMEDIATION.md](./REMEDIATION.md) for Vercel drain ingestion, Sentry mobile
issue polling, deduplication, Codex isolation, draft-PR policy, and operations.
