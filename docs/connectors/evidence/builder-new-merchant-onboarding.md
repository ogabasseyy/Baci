# Bounded builder onboarding evidence

Reviewed 3 December 2026 at source revision
`502e59a9c2a87e4783fcd671cd1799b761374aee`. This evidence covers the optional
private pilot enrollment for one configured synthetic address, with the existing
synthetic owner and store still available through their existing flow.

| Check | Result |
| --- | --- |
| Broker interaction and signed receipt | Unit cases passed for one approval, denial, expired and replayed proofs, wrong binding, and reconnect under fresh OAuth state. |
| Local PostgreSQL and real broker OIDC server | Integration cases passed for atomic storage of the receipt and replay marker, failure recovery, enrollment, decline, reconnect and bound code exchange. The harness uses synthetic upstream identity and exchange fixtures. |
| Web enrollment and private store provisioning | Focused cases passed for the web enrollment flow, first-store eligibility, private draft RPC input, recovery after an interrupted response or retirement, and exact gateway and preview ownership. The application tests use controlled Auth and RPC fixtures. |
| Independent verifier | The loopback verifier accepted the exact enrolled actor and store and denied a cross-store request. Isolated PostgreSQL checked the boolean function and verified that the verifier role has no direct SELECT on the broker connection table. The runtime configuration test confirms only the enrollment ID is copied to the verifier. |
| Private preview relay | The Worker and runner delivery tests passed for path-specific MIME enforcement and the sandbox document headers. |

## Bounded qualification and sandbox limits

Reviewed at `1a46b086cdce0d2399ae3c3316a4017a0f398c0f`.

The pilot renews a live build’s 10-minute lease every three minutes while
finalization is active. The database requires a broker-stamped connection
with the exact owner and store, and refuses renewal after the attempt expires
or settles. The request budget is 54 minutes and the database caps the
attempt at 55 minutes. Independent verification has a 22-minute budget.
Optional performance sampling is limited to five minutes. Ordinary builds
retain their existing lease. A pilot connection made before the stamp was
introduced must reconnect. ChatGPT’s ability to keep an entire qualification
request open remains unverified.

The runner requires a systemd-delegated cgroup v2 subtree. Each job’s
CPU, memory, swap, and process limits are checked against the values written
to its own child cgroup. Cleanup kills and removes that child. The parent
service retains its aggregate resource limits. In an isolated Contabo
rehearsal of `1d5e372d96c394e7e635c01d4b87af71757e4e37`, the kernel reported
2 GiB, one CPU, and 128 tasks for build jobs and 3 GiB, two CPUs, and 256 tasks
for capture jobs. Both allowed zero swap, and both child cgroups were removed
after exit. The transient systemd service used the same limits and changed
only the unit name expected by the helper. The rehearsal used offline
non-root guests and did not change the deployed service or traffic.

The Worker checks response policies before serving preview resources. Local
Worker tests passed 18 cases. A separate local workerd, Caddy, listener, and
vault rehearsal exercised an iframe and opaque-origin script, font, and
image requests. That rehearsal used synthetic resources with the bundled
runtime’s supported 29 July 2026 compatibility date. It did not verify the
deployed relay or ChatGPT client.

The focused lease, independent verifier, and runner suites passed 18 cases,
including expired attempts and child cgroup limit read-back. Four new pilot
migration entries were checked against both replay inventories using their
exact SHA-256 digests. The replay registry and manifest suites passed 54
cases. These tests used local fixtures and made no production migration change.

```sh
node --test apps/builder-execution-proxy/worker.*.test.mjs
pnpm --filter @baci/web exec vitest run --maxWorkers=1 \
  src/lib/experience/pilot-build-lease.test.ts \
  tools/builder-pilot/runtime/runner-cgroup.test.ts \
  tools/builder-pilot/runtime/runner.test.ts \
  tools/builder-pilot/runtime/verifier-deadlines.test.ts \
  tools/builder-pilot/runtime/build-verifier.test.ts
pnpm --filter @baci/web exec vitest run --maxWorkers=1 \
  tools/db/replay-registry.test.ts tools/db/replay-registry-baseline.test.ts \
  tools/db/supabase-history-replay-manifest.test.ts \
  tools/db/supabase-history-replay-sources.test.ts
```

From `apps/web`, the isolated PostgreSQL 17 broker and pilot lease suites
passed three tests, including refusal to renew an expired or non-pilot attempt.

```sh
BACI_BUILDER_LOCAL_PG=1 BACI_BUILDER_LOCAL_PG_MAJOR=17 \
  BACI_BUILDER_LOCAL_PG_BIN=/opt/homebrew/opt/postgresql@17/bin \
  node --test --test-concurrency=1 \
  tools/experience-sql/pilot-qualification-lease.node.test.ts \
  tools/builder-auth/database.node.test.ts
```

The three tests for the final extracted build-qualification and guarded
runner helpers passed at the reviewed revision. The following earlier paths remain part of the
review evidence. The register prioritizes the new migrations, lease and
runner controls within its 20-reference limit.

- `apps/web/src/app/auth/builder-oauth/start/page.tsx`
- `apps/web/src/schemas/pilot-enrollment-schema.ts`
- `apps/web/src/schemas/builder-pilot-schema.ts`
- `apps/web/tools/builder-pilot/provision-private-store.ts`
- `apps/web/tools/builder-pilot/runtime/verifier-target.ts`
- `apps/web/tools/experience-runner/linux-runner.ts`

## Preview CORS and OAuth binding recheck

Reviewed at `281fb97c6ce2f8b4f4212f5a15946fcd4cffb21f`. Sandboxed private preview resources
grant CORS to the opaque origin only. The embedder keeps its existing ability
to frame the document. The Worker forwards Fetch Metadata as present, without
serializing absent headers. Focused OAuth tests cover rejecting a callback when
the ID and access tokens identify different actors, refusing a remote grant,
and binding the code exchange to the configured upstream client.

From the repository root, 17 Worker cases and six runner delivery cases passed.

```sh
node --test apps/builder-execution-proxy/worker.preview-fetch-context.test.mjs \
  apps/builder-execution-proxy/worker.request-context.test.mjs \
  apps/builder-execution-proxy/worker.upstream-response.test.mjs
pnpm --filter @baci/web exec vitest run --maxWorkers=1 \
  --config vitest.experience-runner.config.ts \
  tools/experience-runner/preview-delivery.test.ts
```

From `apps/web/tools/builder-auth`, all 13 focused OAuth cases passed.

```sh
node --test --test-concurrency=1 onboarding-interaction.node.test.ts \
  onboarding-receipt.node.test.ts upstream-client.node.test.ts
```

## Private preview relay recheck

Reviewed at `1b638e0e0ac92c30215ebbef4c66495656bf9775`. The Worker forwards the validated Fetch Metadata
values. The production origin listener checks the same context before invoking
delivery for GET requests. The origin still requires the relay key and the
delivery service validates the ticket against the resource and active binding.
Authenticated HEAD remains a private loopback diagnostic. The pilot service
entry point is documented in the agent access map.

From the repository root, 16 Worker cases and two listener cases passed.

```sh
node --test apps/builder-execution-proxy/worker.preview-fetch-context.test.mjs \
  apps/builder-execution-proxy/worker.request-context.test.mjs \
  apps/builder-execution-proxy/worker.upstream-response.test.mjs
pnpm --filter @baci/web exec vitest run --maxWorkers=1 \
  tools/builder-pilot/listeners.test.ts
```

## First-store and reconnect recheck

The first-store migration makes initial pilot provisioning create-only. It
rejects a placeholder already owned by the enrolled actor and also rejects a
native signup that inserts the same owner while pilot provisioning is in
flight. An already committed private draft remains recoverable. Ordinary builder
connections retain their existing placeholder handling.

The web start route clears its approval and verification state if the receipt
confirmation is lost and directs the user to start a fresh ChatGPT authorization.
The targeted database and web tests passed four and twenty cases respectively.
The final reviewed commit removes a trailing blank line from the new migration.

From `apps/web/tools/builder-auth`:

```sh
BACI_BUILDER_LOCAL_PG=1 BACI_BUILDER_LOCAL_PG_MAJOR=17 \
  BACI_BUILDER_LOCAL_PG_BIN=/opt/homebrew/opt/postgresql@17/bin \
  node --test --test-concurrency=1 \
  draft-provisioning.node.test.ts draft-races.node.test.ts
```

From the repository root:

```sh
pnpm --filter @baci/web exec vitest run --maxWorkers=1 \
  src/app/auth/builder-oauth/start/actions.test.ts \
  src/app/auth/builder-oauth/start/page.test.tsx
```

## Earlier onboarding qualification

The following checks passed at `318ddda20accf7accb218169d3431037024a772c`.
The production pilot entry point and isolated runner daemon were also reviewed
via `apps/web/src/lib/experience/production-pilot.ts` and
`apps/web/tools/builder-pilot/runtime/runner.ts`. The capability register binds
the production integration and Linux runner paths within its reference limit.


From `apps/web/tools/builder-auth`, use the isolated local PostgreSQL fixture
with PostgreSQL 17 binaries. The Docker-backed fixture can run the same cases
when its daemon is available.

```sh
BACI_BUILDER_LOCAL_PG=1 BACI_BUILDER_LOCAL_PG_MAJOR=17 \
  BACI_BUILDER_LOCAL_PG_BIN=/opt/homebrew/opt/postgresql@17/bin \
  node --test --test-concurrency=1 \
  onboarding-interaction.node.test.ts onboarding-receipt.node.test.ts \
  onboarding-receipt-storage.node.test.ts onboarding-server.node.test.ts \
  verifier-enrollment.node.test.ts
```

All 13 tests passed using isolated local PostgreSQL 17. The default Docker
attempt could not start its database fixtures because the Docker daemon was
unavailable.

From the repository root, all 47 tests in these ten files passed.

```sh
pnpm --filter @baci/web exec vitest run --maxWorkers=1 \
  src/app/auth/builder-oauth/onboarding-flow.test.ts \
  src/app/auth/builder-oauth/continuation.test.ts \
  src/app/auth/builder-oauth/onboarding-session.test.ts \
  src/lib/builder-connector/onboarding-proof.test.ts \
  tools/builder-pilot/enrolled-store.test.ts \
  tools/builder-pilot/provision-private-store.test.ts \
  src/lib/builder-gateway/pilot.test.ts \
  src/lib/experience/production-integration.test.ts \
  tools/builder-pilot/runtime/verifier.test.ts \
  tools/builder-pilot/ops/generate-runtime-config.test.mjs
```

The relay and runner delivery suites passed six tests each.

```sh
node --test apps/builder-execution-proxy/worker.upstream-response.test.mjs
pnpm --filter @baci/web exec vitest run --maxWorkers=1 \
  --config vitest.experience-runner.config.ts \
  tools/experience-runner/preview-delivery.test.ts
```

Deployed ChatGPT authorization and delivery of a real synthetic mailbox
verification code remain unverified for this revision. These checks created no
production account, store, order or payment and made no connector submission.
