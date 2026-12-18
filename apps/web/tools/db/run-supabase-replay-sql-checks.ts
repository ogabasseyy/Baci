import path from 'node:path';
import { applySupabaseReplaySql } from './apply-supabase-replay-sql';
import type { ReplayProjectOwnership } from './replay-project-ownership';
import type { ReplayRuntimeDependencies } from './supabase-history-replay-runtime';
import type { ReplayCommand } from './supabase-history-replay-types';
import {
  assertSupabaseReplayDatabaseUrl,
  createSupabaseReplayDatabaseEnvironment,
} from './supabase-replay-contract';
import type { ExpectedSupabaseReplayResources } from './supabase-replay-expected-resources';

// These registered suites verify real PostgREST session identity, not just SET
// ROLE. Keep fixture-admin authority off all migrations and all other checks.
const SESSION_IDENTITY_SUITES = new Set([
  'supabase/tests/jumia_create_claim.sql',
  'supabase/tests/jumia_create_settlement.sql',
  'supabase/tests/jumia_native_oauth_order_notification.sql',
  'supabase/tests/jumia_native_oauth_order_selection.sql',
  'supabase/tests/jumia_native_order_checkpoint.sql',
  'supabase/tests/jumia_native_order_window_subdivision.sql',
  'supabase/tests/jumia_order_cache_payload_binding.sql',
  'supabase/tests/jumia_order_cross_window_overlap.sql',
  'supabase/tests/jumia_order_durable_window.sql',
  'supabase/tests/jumia_order_expo_terminal.sql',
  'supabase/tests/jumia_order_scheduler_storage.sql',
  'supabase/tests/jumia_preflight_anchored_candidate.sql',
  'supabase/tests/jumia_preflight_claim_scope.sql',
  'supabase/tests/jumia_preflight_cold_start_recovery.sql',
  'supabase/tests/jumia_preflight_connection_proof.sql',
  'supabase/tests/jumia_preflight_intent_e2e.sql',
  'supabase/tests/jumia_preflight_observation_issuance.sql',
  'supabase/tests/jumia_preflight_proof_source_scope.sql',
  'supabase/tests/jumia_preflight_scheduler_credential.sql',
  'supabase/tests/jumia_product_update_requests.sql',
  'supabase/tests/jumia_sa_expo_terminal_overlap.sql',
]);

// Run this on the same psql session, before the file. ON_ERROR_STOP prevents
// test execution if the role or pinned server no longer matches the fixture.
const ASSERT_FIXTURE_SESSION = `DO $$
BEGIN
  IF session_user <> 'supabase_admin' OR current_user <> session_user
    OR current_setting('server_version_num') <> '170006'
    OR NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = session_user AND rolsuper)
    OR NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'postgres' AND NOT rolsuper)
  THEN RAISE EXCEPTION 'Replay SQL-check fixture session mismatch'; END IF;
END $$;`;

type Options = {
  apply: (sqlPath: string) => Promise<unknown>;
  databaseUrl: string;
  expected: ExpectedSupabaseReplayResources;
  ownership: ReplayProjectOwnership;
  psqlBin: string;
  root: string;
  run: ReplayCommand;
  runtime: Pick<
    ReplayRuntimeDependencies,
    'assertResources' | 'inspectResources' | 'repositoryPath'
  >;
  sqlChecks: readonly string[];
};

async function ownedFixtureEnvironment({
  databaseUrl,
  expected,
  ownership,
  run,
  runtime,
}: Options) {
  const { projectId, ports } = ownership;
  const port = ports['db.port'];
  await runtime.assertResources(
    await runtime.inspectResources(projectId, run),
    expected,
    {
      allowPartial: false,
      projectId,
    }
  );
  const published = await run('docker', [
    'port',
    `supabase_db_${projectId}`,
    '5432/tcp',
  ]);
  const bindings = published.stdout.trim().split(/\r?\n/);
  const ipv4 = bindings.filter(
    (binding) =>
      binding === `0.0.0.0:${port}` || binding === `127.0.0.1:${port}`
  );
  const ipv6 = bindings.filter(
    (binding) => binding === `[::]:${port}` || binding === `[::1]:${port}`
  );
  if (
    ipv4.length !== 1 ||
    ipv6.length > 1 ||
    ipv4.length + ipv6.length !== bindings.length
  ) {
    throw new Error('Replay SQL-check fixture port mismatch');
  }
  assertSupabaseReplayDatabaseUrl(databaseUrl, port);
  const env = createSupabaseReplayDatabaseEnvironment(databaseUrl);
  if (env.PGUSER !== 'postgres' || env.PGDATABASE !== 'postgres') {
    throw new Error('Replay SQL-check fixture connection mismatch');
  }
  return {
    ...env,
    // Use the IPv4 loopback covered by the Docker binding we just verified.
    PGHOST: '127.0.0.1',
    PGUSER: 'supabase_admin',
    PGOPTIONS: '-c plpgsql.check_asserts=on',
  };
}

export async function runSupabaseReplaySqlChecks(
  options: Options
): Promise<void> {
  const { apply, psqlBin, root, run, runtime, sqlChecks } = options;
  for (const [index, check] of sqlChecks.entries()) {
    const sqlPath = await runtime.repositoryPath(root, check);
    const stage = { kind: 'sql-check' as const, ordinal: index + 1, sqlPath };
    if (!SESSION_IDENTITY_SUITES.has(check)) {
      await applySupabaseReplaySql(apply, stage);
      continue;
    }
    if (sqlPath !== path.resolve(root, check)) {
      throw new Error('Replay SQL-check fixture path mismatch');
    }
    const fixtureEnv = await ownedFixtureEnvironment(options);
    await applySupabaseReplaySql(
      (file) =>
        run(
          psqlBin,
          [
            '-X',
            '-w',
            '-v',
            'ON_ERROR_STOP=1',
            '-v',
            'VERBOSITY=sqlstate',
            '-c',
            ASSERT_FIXTURE_SESSION,
            '-f',
            file,
          ],
          { env: fixtureEnv }
        ),
      stage
    );
  }
}
