# Jumia create dispatch (R4, disabled)

This is a server-only boundary, not an activation procedure. No route, worker
registration, production session or credential issuer, schedule, or new database
grant is provided. Neither a browser selection nor cached history is authority
to create a listing.

## Handoff and recovery

- `makeJumiaCreateDispatcher` takes a trusted canonical selection. Only a complete
  R2 batch with exact R3 absence evidence, live source, entitlement, grant and
  destination can finalize. Preparation checks every pack against the returned
  frames before COMMIT and checks the acknowledged result again.
- One group consumes one quota slot and creates one immutable attempt in the
  same transaction. Only that caller's positive COMMIT acknowledgment, within
  its handoff window, permits the single POST. A provisional result is not
  permission. Discard uncertain connections; never put them back in a pool.
- On timeout or lost acknowledgment, leave the attempt unknown. Do not recreate
  the batch, clear its attempt, refund its slot, or retry the POST. Cancellation
  applies only to unsent groups. A `held` result can include earlier sends.
- `recorded` means feed IDs were stored, not that products exist or passed QC.
  `makeJumiaCreateObserver` takes an attempt ID, loads original scope and
  reserves a read before each GET. The limits are three feed reads and eight
  catalog reads per SKU. Exhaustion, disputed ownership or inconclusive evidence
  cannot authorize another create. Escalate unresolved attempts for evidence
  review; do not infer success from a display status.

## Release prerequisites

Creation is limited to the supported Nigerian self-authorization scope. Do not
enable OAuth creation by substituting another credential. The existing 30-second
proof cannot be extended by this path. A large batch may exhaust that window
during preflight or between groups. Keep dispatch disabled until there is a
reviewed proof-lifecycle solution, trusted canonical input provenance and a
restricted scheduler with independently verified credential and session
adapters. The session must expose real transaction status, synchronous commit
with fsync enabled, and physical discard on uncertainty.

## Offline verification

Run the repository's disposable chronological replay from the repository root:

```sh
pnpm --filter @baci/web db:replay:chronological --sql-check-registry apps/web/tools/db/replay-registry
```

The registry includes rollback-only claim and settlement contracts. The separate
`supabase/tests/jumia_create_settlement_commit.sql` uses real COMMITs and must
only run on a fresh disposable local replay database with synthetic data and
explicit psql variables `ON_ERROR_STOP=1` and `jumia_create_disposable=true`.
Never use a linked, shared or hosted database. The colocated `jumia-create-*`
Web tests use synthetic credentials and mocked network boundaries.

The dispute concurrency test uses a **different** target: a pristine, disposable
Unix-socket-only initdb cluster with TCP disabled and dblink available. It
creates stub objects and roles, and rejects a nonempty target. Run
`supabase/tests/jumia_create_settlement_dispute_snapshot.sql` only in that
isolated cluster with psql variable `jumia_create_snapshot_disposable=true`,
never in the replay project.
