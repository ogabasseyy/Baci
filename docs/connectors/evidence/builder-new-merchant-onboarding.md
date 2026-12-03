# Bounded builder onboarding evidence

Reviewed 3 December 2026 at source revision
`cecb8e7f48113db6f5269cefdcc7a3eba058ac32`. This evidence covers the optional
private pilot enrollment for one configured synthetic address, with the existing
synthetic owner and store still available through their existing flow.

| Check | Result |
| --- | --- |
| Broker interaction and signed receipt | Unit cases passed for one approval, denial, expired and replayed proofs, wrong binding, and reconnect under fresh OAuth state. |
| Local PostgreSQL and real broker OIDC server | Integration cases passed for atomic storage of the receipt and replay marker, failure recovery, enrollment, decline, reconnect and bound code exchange. The harness uses synthetic upstream identity and exchange fixtures. |
| Web enrollment and private store provisioning | Focused cases passed for the web enrollment flow, first-store eligibility, private draft RPC input, recovery after an interrupted response or retirement, and exact gateway and preview ownership. The application tests use controlled Auth and RPC fixtures. |

## Reproduce

From `apps/web/tools/builder-auth`, use the isolated local PostgreSQL fixture
with PostgreSQL 17 binaries. The Docker-backed fixture can run the same cases
when its daemon is available.

```sh
BACI_BUILDER_LOCAL_PG=1 BACI_BUILDER_LOCAL_PG_MAJOR=17 \
  BACI_BUILDER_LOCAL_PG_BIN=/opt/homebrew/opt/postgresql@17/bin \
  node --test --test-concurrency=1 \
  onboarding-interaction.node.test.ts onboarding-receipt.node.test.ts \
  onboarding-receipt-storage.node.test.ts onboarding-server.node.test.ts
```

All 12 tests passed using isolated local PostgreSQL 17. The default Docker
attempt could not start its database fixtures because the Docker daemon was
unavailable.

From the repository root, all 24 tests in these five files passed.

```sh
pnpm --filter @baci/web exec vitest run --maxWorkers=1 \
  src/app/auth/builder-oauth/onboarding-flow.test.ts \
  tools/builder-pilot/enrolled-store.test.ts \
  tools/builder-pilot/provision-private-store.test.ts \
  src/lib/builder-gateway/pilot.test.ts \
  src/lib/experience/production-integration.test.ts
```

Deployed ChatGPT authorization and delivery of a real synthetic mailbox
verification code remain unverified for this revision. These checks created no
production account, store, order or payment and made no connector submission.
