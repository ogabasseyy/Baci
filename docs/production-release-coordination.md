# Production release coordination

## Operator entry point

After this change is reviewed and merged, use a clean checkout of current main:

```sh
node .github/scripts/release-production.mjs --approve-production --approve-prebuilt-fallback
```

The coordinator dispatches the release workflow, which installs and verifies
the exact revision's isolated workers before migrations or publication. It
then checks the workflow and live alias. It does not activate REDVAULT or send payments.
Production now builds on the approved VPS runner and publishes prebuilt output.
The publication guard resolves an existing GitHub CLI from PATH or the runner
user's `~/.local/bin`. It checks CLI/API/store access before the build and repeats
the worker-overlap check before publication and every promotion attempt.
The legacy `--approve-prebuilt-fallback` flag remains required by the coordinator's
CLI contract; it does not change the runner or authorize a GitHub-hosted build.
Any future emergency change to a GitHub-hosted builder requires explicit owner
approval. Vercel cloud builds remain outside this flow.

The coordinator requires authenticated GitHub and Vercel CLIs. The approved VPS
runner must meet the isolated worker deployment prerequisites. The Vercel
CLI must be >= 50.5.1, the first release shipping `vercel api` for live-alias
verification; older CLIs are refused before dispatching. It refuses
dirty or stale checkouts and concurrent deployments, verifies the dispatched SHA,
requires a successful isolated worker sync, rejects skipped publication, and checks
the serving Vercel alias against the expected project, production state and SHA.
It does not retry indeterminate dispatches or remove production overlap barriers.
If it crashes or reports an indeterminate dispatch, reconcile the existing release before removing its local lock.

## Unattended integration boundary

This entry point is not an installed automatic-on-merge workflow. Do not invoke it
inside deploy.yml: it coordinates a separate workflow dispatch.
Before unattended integration, move release initiation into one outer coordinator,
disable competing push publication, and retain manual dispatch as a coordinated
operator path. Until then the guarantees in this document (SHA pinning,
dispatch correlation, skipped-publication rejection, live-alias checks)
apply to coordinator-driven workflow_dispatch releases only;
push-to-main publication keeps its existing uncoordinated path.
A push deploy interleaving a coordinated release is a known residual
race: it publishes outside the sibling check, and the trailing
live-alias verification fails the coordinator run without preventing
the extra publication. The coordinator identifiers correlate a
coordinator run with its dispatch; they are not authorization —
anyone with workflow_dispatch permission and the right SHA passes
the gate, so keep dispatch permission tightly scoped. Do not
double-run the entry point for an already-released commit without a reason:
republication wastes a deploy cycle unless runtime configuration has changed.
Never run two coordinators concurrently
(even on different machines): the lock is local-only and the sibling
abort is best-effort, so concurrent runs are procedurally forbidden,
not just detected. Freeze main pushes for the duration of a coordinated
release: push deploys bypass the sibling check and can only be caught
after the fact by live-alias verification.
Provision restricted runner authentication and trusted VPS access
without copying personal SSH keys or introducing a broad permanent token.

An unattended coordinator still needs deliberately provisioned GitHub and Vercel
CLI access. Do not repurpose the iOS signing key as a release credential.

The behind-base hook now validates ops/gigl-promote-record as an operational tree
instead of comparing its separate history with main. It permits only one valid
record plus validated barrier blobs, rejects application files, executable files,
symlinks, malformed records and non-fast-forward updates, and leaves the other
pre-push checks in place. Deploy only after this hook change is merged and present
in the clean release checkout; do not disable global hooks to make an old checkout pass.

## Safety and evidence

### Shared VPS build resources

The production build and both Android release jobs share the job-level
`production-prebuilt-deploy` concurrency group with `cancel-in-progress: false`,
so a web deploy and an Android release never build on the VPS at the same time.
GitHub keeps one running and one pending job per group: a newer waiting job
replaces an older pending one. That is intentional for deploys (the exact-main
guard would refuse the stale one anyway). A superseded Android main build is
refused before setup by `refuse-superseded-android-build.sh`; re-run a displaced
tag release manually. `concurrency.queue: max` is deliberately not used: the
pinned actionlint rejects it and the CWV runner authority pins the lint config
byte-for-byte. Revisit when actionlint gains support
(https://github.com/rhysd/actionlint/issues/657).

The VPS deploy runner's CPU budget is two cores (`CPUQuota=200%`,
`CPUWeight=100`). Apply both runtime and persistent systemd properties without
restarting the service; verify `cpu.max` is `200000 100000` and the service PID
and start time remain unchanged. Do not restart an active release runner.

The October 25 interruptions at 17:41 and 18:55 UTC were global kernel OOM
kills of the native TypeScript compiler. Systemd's `OOMPolicy=stop` then
stopped the runner, which surfaced as a Ctrl-C cancellation. Preserve that
containment policy. Production Next.js checks use `tsconfig.build.json`,
which retains every non-test source and all strict compiler settings but
omits test roots. The normal `pnpm turbo typecheck` still uses the complete
application-and-test configuration. The scope regression test enforces this
separation and the explicit `ignoreBuildErrors: false` setting.
`next build` regenerates `.next/types/link.d.ts` immediately before its own
type check, so the typed-route preparation that `pnpm typecheck` applies in
place cannot survive there. The `build` script therefore runs `next typegen`
and writes the prepared declaration to `.typed-navigation/link.d.ts`;
`tsconfig.build.json` lists that copy under `files` and excludes the
regenerated file, so a build that skipped the preparation fails with TS6053
instead of silently dropping typed-route checks.
On a fresh checkout, run `next typegen && node tools/prepare-typed-navigation.mjs --output .typed-navigation/link.d.ts` in `apps/web` (or `pnpm typecheck:build`, which also type checks) before a bare `tsc -p tsconfig.build.json`, which otherwise fails with TS6053.
`typecheck:build` passes `--incremental false` because a stale `.next/cache/tsconfig.build.tsbuildinfo` let an unprepared declaration pass without being re-checked; do not trust an incremental result when verifying this path by hand.
`build:ci` compiles without type checking, so only a production build
exercises this path: a TS2589 in a deploy with green PR checks means the two
have drifted.
The production build also supplies `GOMEMLIMIT=6GiB` to the native Go
compiler. This is a soft garbage-collection budget, not a hard memory cap;
`NODE_OPTIONS` only budgets Node.js. The host has 24 GiB swap after adding
an 8 GiB root-owned mode-0600 `/swapfile-baci-build`, registered in
`/etc/fstab`; `/etc/fstab.baci-build-20261025` preserves the prior file.
Do not disable the OOM policy or type checking to hide a build failure.


- Preserve the worker capability smoke, immutable checkout, cron quiescence,
  promotion records, deployment locks, migration ordering and rollback paths.
- A successful workflow is insufficient if its publishing job was skipped.
- A latest deployment listing is insufficient: resolve the actual production alias.
- Restrict retries to demonstrably idempotent steps; reconcile ambiguous outcomes.
- Keep provider issuer evidence, commercial terms, campaign activation and real
  payments explicitly controlled. Infrastructure automation cannot invent them.
- Test stale commits, concurrent releases, worker failure, main advancement,
  dispatch ambiguity, skipped publishing and stale/wrong-project live aliases.
- Create ops/gigl-promote-record orphan: a new branch validates its full
  reachable history, so non-orphan creation from unrelated history is refused.
- The pre-push hook is client-side and bypassable (`--no-verify`); the
  default branch re-validates the operational branch from the last
  validated tip on a 15-minute schedule as the backstop (a `push` trigger
  cannot work: GitHub sources push workflows from the pushed ref, which
  never contains CI files). Validating from the cached tip enforces
  fast-forward, so force-push rewrites fail even when every rewritten
  tree is shape-valid. A cache miss fails closed without re-seeding
  (recover via manual dispatch with confirm_reseed after out-of-band
  verification), so an eviction can never launder a rewrite.

## Sources

- https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments
- https://docs.github.com/en/actions/concepts/workflows-and-actions/concurrency
- https://vercel.com/kb/guide/how-can-i-use-github-actions-with-vercel

GitHub concurrency does not automatically serialize other workflows merely
because they share an environment. All production entry points must participate
in the same coordination protocol. Keep cancel-in-progress disabled across mutations.

## Checkout-shipping recovery activation and rollback floor

The initial eleven recovery migrations form one atomic group in the production
migration applier: RPC creation, grants, later guards and the closed activation
row become visible together. Before any migration mutation, the applier requires either the entire group
pending or the entire group already applied, verifies recorded identities and
refuses incomplete group files. Stop and reconcile partial history before release.
The only supported predecessor upgrade is an explicitly approved coordinated
release with all ten original recovery migrations applied under their exact
identities, all eleven source files present, no activation table/history row,
and no saved recovery previews. Use:

```sh
node .github/scripts/release-production.mjs --approve-production --approve-prebuilt-fallback --approve-recovery-gate-reconciliation
```

This optional approval reaches the migration job only on a coordinated manual
dispatch; ordinary main pushes keep the partial-history rejection. Capped passes
defer the gate upgrade while still applying migrations at or below the cap so the
existing hook probes can complete. The uncapped pass installs only the new closed
gate before any remaining pending migration. Its
transaction locks and rechecks the migration identities and empty preview table;
changed history, an existing gate, or saved previews aborts the repair. Do not
clear previews or modify orders to make that check pass. Any other partial state
needs separate investigation. This upgrade does not retroactively make the ten
previously applied migrations atomic or prove that recovery was never used.

The recovery activation migration defaults the private release row to disabled.
Context and preparation, and every first confirmation, enforce it inside the
shared database assertion. Application UI state cannot enable it. Confirmed
idempotent acknowledgments remain read-only and keep their existing actor and
selected-quote checks. Disabling the row waits for in-flight recovery
transactions holding its shared lock.
The preview insert/confirmation trigger independently enforces the gate for
older calls that already passed the previous assertion. A rejected confirmation
rolls back its entire transaction; confirmed audit redaction remains available
while the gate is closed.

Run the existing coordinator from clean current main with the approved flags.
Keep recovery disabled while its migrations, worker capability smoke, app
publication, serving alias and health checks run. Complete Android recovery QA
against approved isolated fixtures before activation. Do not publish the mobile
feature or call live carrier booking as a substitute for QA.

The first successfully verified coordinated deployment establishes the new
compatible rollback floor: its commit must contain the reviewed complete-original
or complete-surviving domestic quote validation, shipment mapping, and passing
refund/package regressions. Resolve the actual `ogabassey.com` production alias
and verify READY, expected project and exact commit; record that immutable
production deployment ID and commit as the compatible artifact. Keep it retained
and available for production rollback. The pre-recovery deployment
`32e893bf99bb8060e55e7440d3288418efa43189` is incompatible after recovery writes
and must not be used; the activation table independently rejects that known SHA.

Only after all these checks, the release operator may use the approved database
connection to update the single operational row, with the verified values:

```sql
BEGIN;
UPDATE private.checkout_shipping_recovery_release_activation
SET enabled = true,
    rollback_deployment_id = '<verified production deployment ID>',
    rollback_commit_sha = '<verified compatible commit SHA>',
    verified_at = now()
WHERE singleton IS TRUE AND enabled IS FALSE
RETURNING enabled, rollback_deployment_id, rollback_commit_sha, verified_at;
COMMIT;
```

The placeholders must be replaced with live verified metadata. Require exactly
one returned row, then read the row back. A missing or already-enabled row needs
reconciliation, not an unguarded retry. This is release configuration, not order
data; no production order, quote, funding or refund is manually edited. The
activation row has RLS and no client or service-role table privileges.

To stop new recovery writes during an incident, the operator may set only
`enabled = false` on this singleton row and verify it. This does not undo saved
quotes, change fees, book shipments, or make the old incompatible deployment safe
to restore. Use only a compatible retained artifact for application rollback.

## Santa Savings staff delivery

Vercel Cron calls the scheduled route in `vercel.json` with HTTP GET. HEAD
returns 405 without running the worker, and responses carry `Cache-Control:
no-store`. A run checks for an existing staff conversation
before creating one and must atomically reserve the case's current attempt marker
before making a provider write. These checks protect against overlapping ticks
and retries after an interrupted delivery.

`GET /api/cron/santa-savings-review` validates `CRON_SECRET` before its
server-only queue wrapper can create a database client. Temporary use of the
shared credential factory is confined to this route and wrapper. The
event-pipeline authority checks pin the call path and the existing factory
hash in `apps/web/src/lib/supabase/service.ts`. The factory uses the Supabase
service-role key, which bypasses RLS wherever its database grants allow.
Provisioning a restricted worker role and credential is a separate change.
The queue reads only `CRON_SECRET` directly, keeping the broader application
environment outside the queue's import graph.

The migration grants SELECT on the queue's display, filter and ordering
columns in `santa_savings_entries`, and UPDATE on only the conversation,
attempt, queue-check and quarantine markers. The wrapper's only RPC,
`find_unbound_santa_savings_case(uuid[])`, runs with caller privileges and
returns at most one pending unbound merchant ID.
Every queue marker update uses both the matched merchant ID and the goal ID.

A run returns HTTP 500 for delivery or queue failures and quarantined cases,
and HTTP 503 when a pending merchant is missing a binding or the binding
probe fails. Both may carry `partial_failure` with the counts for successful
and failed cases. Failure logs include the worker stage and a SQLSTATE when
available.

The worker can attempt up to four cases per five-minute tick. Its response
counts cover that invocation. To check the backlog, count the campaign
merchant’s decided `santa_savings_entries` rows where both
`chatwoot_conversation_id` and `chatwoot_quarantined_at` are null. Use the oldest
`submitted_at` in that set to check how long cases have been waiting. Backlog
alerting should use this queue query. A successful tick can leave cases queued.
The schedule continues after the submission window closes, so a late spike can
delay staff follow-up while preserving each submitted letter and its verdict.

Each shopper can enroll once in this campaign. A cancelled or spent plan keeps
its entry, so the shopper cannot restart the challenge for a different device.
Santa verifies the saved amount from the goal balance after completed savings
allocations. Pending payment attempts leave that balance unchanged.
The submitted letter, original device and verified verdict stay fixed after
the campaign closes. A device swap requires a verified past campaign cutoff.
Each entry has a foreign key to its campaign and campaign cutoffs are required.
The device stays locked if the cutoff cannot be verified. Staff cases continue
to show the original campaign snapshot.

Santa auto-debit ends at the live campaign cutoff or at the end of the plan’s
original maturity date in Lagos, whichever comes first. Extending the campaign
to later calendar days does not extend existing debit authorizations.

If a worker stops after authorizing a debit, the next reconciliation pass files
an operator review and checks the original reference with Paystack’s read-only
verification API. A verified payment uses the standard wallet credit and savings
allocation. A verified failure closes the attempt. Missing, mismatched or
nonterminal evidence keeps the review open and its payment keys reserved.

## Santa Savings compatibility OTA

Set the repository Actions variable `STOREFRONT_OTA_ONLY_APPROVAL` to
`4665:<full reviewed PR head SHA>` for the verified merge. Remove it after both
store workflows report skipped native jobs.

Use the squash subject `feat(storefront): launch Santa Savings Challenge
[storefront-ota-only]` on one line. The iOS and Android storefront workflows
skip the native jobs when GitHub confirms that single marked push to main is
the recorded merge commit for the approved PR head and every changed path is
eligible for the OTA. An unresolved match, missing approval setting or invalid
marked push fails before starting a native job. Existing native runs keep their
own queues.
Retain the exact-head squash guard and complete the API deploy and campaign
configuration before publishing any Santa update.
If `main` advances before the squash, sync the branch and review the new base
before merging. The classifier uses GitHub's recorded merge SHA for this PR.
Remove the one-time classifier and its release-gate test in a workflow-only
follow-up after verifying the merge's skip.

The signed storefront OTA workflow has a compatibility export for iOS
`2.1.699-ios-sdk58-rn0880-splashmotion1` and Android
`2.0.1-android-sdk58-rn0880-splashmotion1`. The export keeps Quiz edge admission
off for those two binaries. Use the runtime embedded in each released app and
verify the signed manifest after publishing. App Check remains part of the
default runtime for new native builds.
