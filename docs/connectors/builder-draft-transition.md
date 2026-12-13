# Private draft transition

This release supports native web requests on both sides of the database switch.
Deploy the compatible worker before the web artifact. Use the signed-in user's storage check on every
operation. Only the existing guard's explicit legacy result selects the original
adapter. A failed private operation never retries against public columns.
Settings continue through the stable identity RPC, whose implementation changes
in the transaction. Public pages continue to read published data only. Account
linking and publication flags stay unchanged.

## Before the maintenance window

1. Retain a known working web deployment with this compatibility bridge and
   a worker artifact that consumes captured starters. Verify that every active
   web alias and job launcher points to a compatible release or is drained.
   Drain existing jobs with the compatible worker. The database requires a captured starter for every new layout job after the switch.
2. Snapshot page IDs, merchant IDs, timestamps and all four draft fields in
   operator-only storage. Restore to an isolated table with the private table's
   constraints. Compare both directions with EXCEPT and check public data separately.
3. Exercise the guarded procedure inside a rollback-only transaction. Verify
   column removal, exact private data parity, RLS and denied anonymous and
   service-role reads. After rollback verify the original schema and matching
   contents. Stop for drift, active full-code heads or a failed check.

## Switch and recovery

Drain old layout jobs and stop old workers. In a bounded transaction lock
ai_jobs, page_configs and builder_page_drafts in that order with NOWAIT.
Recheck the snapshot and empty queue, set the transaction-local approval,
call builder_authorization.cutover_private_drafts() and repeat the parity and
access checks before commit. The procedure rejects any legacy enqueue that
waited behind the switch. Refresh schema discovery and test with a synthetic
owner. Never use a real merchant for a write probe.

Before commit an error rolls back the transaction. After commit keep private
storage intact. Restore the retained compatible web and worker artifacts if
necessary. Pause mutations for any data discrepancy and reconcile only
affected private rows against the protected snapshot and subsequent writes.
Never restore drafts to public columns or route traffic to a legacy-only build.
