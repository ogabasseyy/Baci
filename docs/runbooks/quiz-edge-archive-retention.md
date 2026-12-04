# Quiz edge archive retention and deletion

Keep live events on `v1_pg_admissions` until the retention and account-deletion decisions in the [live quiz production design](../superpowers/specs/2026-08-04-live-quiz-production-experience-design.md#open-approval-items) are approved for the R2 archive and the deletion procedure has been verified. The event column and preparation RPC default to `v1_pg_admissions`. Leave `admissionSettlementVersion` unset or explicitly select `v1_pg_admissions` in the Edge Rooms launch request. The equivalent direct RPC argument is `p_admission_settlement_version`. `v2_edge_manifest` is an explicit per-event choice, and the preparation RPC also requires the archive signing key to be provisioned. Existing live events keep their pinned settlement version.

Keep `v1_pg_admissions` selected for mixed-version live audiences. Before separately approving a live `v2_edge_manifest` event, verify that all admitted mobile builds forward the event ID when recovering a result from origin. In older builds, a player can lose the Edge read ticket or ignore a pending Edge response. Their origin request then contains only an attempt ID, so it cannot distinguish a page that has yet to arrive from an unrelated ID. The launch pin does not enforce a mobile minimum build.

After both decisions are approved and the deletion procedure is verified, a database owner records the exact draft event UUID and the approved decision reference in `private.quiz_edge_manifest_launch_approvals`. Merchant, application and worker roles cannot grant approval. Both preparation and launch require that row for `v2_edge_manifest`. Removing it blocks a prepared draft from launching. For an event that already launched, use the existing cancellation workflow when applicable and retain the decision record.

## Data and recovery

`QUIZ_ARCHIVE_R2` stores a root and numbered NDJSON parts for each sealed room under `quiz-archive/v2/<eventId>/`. The parts contain per-player IDs, leaderboard usernames, outcomes, and attempt bundles with device hashes and answer transcripts. Treat the objects and any recovery copies as private player data. Restrict access to the Worker and authorized recovery operators.

Archive RPCs require the project `SUPABASE_ANON_KEY` at the gateway and `QUIZ_BATCH_WORKER_JWT` for the restricted database role.

The Worker addresses each coordinator by event ID, giving each event its own settlement job and storage. The Worker verifies a signed root and checksums for the parts before reading attempts. It excludes deleted or blocked attempts and aliases suppressed names when materializing results. The private shard metadata retains player and attempt IDs to apply later privacy updates and recognize the caller’s own result. Leaderboard responses expose display names, rank and score fields, and an own-player flag. The signed R2 objects remain intact. Settlement clears its temporary SQLite staging data, and the room and result shards have separate expiry rules. The repository defines no R2 expiry or account-deletion job for these objects.

## Suppress a published participant’s name

For a manifest-only participant, an authorized operator verifies the event ID, publication version and attempt ID against the signed room archive. Call the private database function `private.suppress_quiz_manifest_identity_v3(event_id, publication_version, attempt_id, actor_id, reason)` with the operator’s identity and the approved reason. The function accepts an activated live event with that exact version and preserves the first audit entry on retry. The periodic privacy refresh delivers the event-scoped attempt ID to result shards. Verify the alias on the public leaderboard after refresh. The canonical attempt suppression workflow remains available for origin-backed attempts.

## Block an attempt before the archive cutoff

An authorized platform operator with `operations.manage` verifies the event ID, publication version and attempt ID against the signed room archive. Run `private.block_quiz_manifest_attempt_v3(event_id, publication_version, attempt_id, actor_id, reason)` through the trusted service-role operator path after the initial exclusion snapshot pins that version. The function records the operator ID, reason and timestamp. Resending the same request preserves the original audit entry. Before activation, the decision also applies to candidate and winner eligibility. After activation, the function still accepts nonwinning attempts until PostgreSQL seals the final privacy revision. An activated award recipient or a new request after the cutoff requires separate operator escalation.

## Publication visibility

Manifest result shards and periodic privacy refreshes use the persisted event close plus seven days for expiry. A seal after the scheduled end keeps the privacy refresh active through the result retention window.

Archive settlement stages each result page and its metadata in both the attempt and event shard namespaces. The Worker then asks PostgreSQL to activate the exact staged version. PostgreSQL rechecks live readiness and transfers the prize or releases the reservation in the same transaction that publishes the origin result. A canonical winner claim can become available at that commit. An activation retry for the same version reuses the immutable award receipt.

The Worker applies the pinned privacy revision, compacts ranks after moderation and restages corrected rows when needed. The final PostgreSQL confirmation captures any new restrictions and requests another revision, or confirms the applied revision as the archive snapshot cutoff. Before the local marker exists, retries recheck current restrictions and reuse the existing award receipt. The Worker commits the coordinator publication version immediately after confirmation, then reports materialization complete in a separate retryable step. Final shard results and leaderboard reads require shard metadata to match that coordinator version. Periodic control refreshes continue to enforce later privacy and moderation changes.

The DB Replay quality gate runs native PostgreSQL ranking and candidate-signature parity for quiz Worker and database changes. To reproduce it locally, set `PG_BIN` to the PostgreSQL server binary directory and run `pnpm --filter @baci/quiz-room-prototype test:ranking-parity` as an unprivileged user.

If activation reports `Staged archive winner is no longer eligible`, the reserved prize and all public results stay on hold. For a temporary origin restriction with a known expiry, the Worker schedules an eligibility recheck at that expiry. Other restrictions remain on operator hold. An authorized operator can restore valid eligibility sooner and resend the current control snapshot to `POST /api/quiz/admin/control-state` with the event ID and `retryArchiveActivation: true`. PostgreSQL repeats the eligibility check before transferring anything. If the winner cannot be restored legitimately, cancel the event through the authorized origin lifecycle and send its cancelled control snapshot. Origin cancellation releases the reservation, and the coordinator wakes to publish its empty cancellation result. Do not change the pinned rank or override the failed eligibility check.

## Room manifest compatibility

The PostgreSQL preparation RPC generates room IDs by appending `:room-` and a four-digit, zero-padded index to the canonical event UUID. It preserves numeric order from room 0000 through at most room 0255, which also matches the coordinator's lexical order. The Worker rejects a v2 manifest if the supplied rooms and expected pin disagree, contain duplicates, arrive in a different order, or contain characters that make the Worker and SQL archive encoders disagree. For the generated IDs, the Worker encodes the colon as `%3A`, and the archive receipt RPC derives the same object key. Settlement compares the pinned array and verifies the candidate signature using that exact room order.

## Authorized cleanup

1. Record the event ID, the deletion request or approved retention decision, and whether the event still needs the signed objects for settlement, reconciliation, or recovery. Check the event's terminal settlement and publication state before releasing the recovery copy. Escalate a request affecting an event still in recovery to the privacy and quiz operations owners.
2. If the approved disposition is whole-event erasure and recovery no longer needs the archive, use the configured private bucket. List every page under the exact event prefix. Review the root and part keys, including incomplete room writes, before deleting those keys. Re-list the same prefix to verify it is empty. Apply the same approved disposition to any separately retained recovery copies.
3. Record when the deletion was approved, completed, and verified. Include the event ID and object count without copying player data into the record. If objects remain, keep the request open and retry cleanup for the same event.

Each part can contain multiple players, and rewriting a part changes its checksum chain. For a request covering one player, the current implementation has no supported selective R2 erase operation that preserves signed recovery. Escalate the request for an approved disposition. A suppressed leaderboard or an expired result shard does not complete R2 deletion.
