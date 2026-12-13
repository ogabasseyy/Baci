import type { ClientBase } from 'pg';
import { verifierDatabaseDeadlines } from './verifier-database-deadlines';
import { verifyVerifierDatabaseRole } from './verifier-database-role';

type VerifierDatabaseSession = Pick<ClientBase, 'query'>;

async function verifyVerifierDatabaseDeadlines(
  session: VerifierDatabaseSession
) {
  const { rows } = await session.query<{
    statement_timeout_ms: number;
    lock_timeout_ms: number;
  }>(`SELECT
    (SELECT setting::integer FROM pg_catalog.pg_settings WHERE name='statement_timeout' AND unit='ms') AS statement_timeout_ms,
    (SELECT setting::integer FROM pg_catalog.pg_settings WHERE name='lock_timeout' AND unit='ms') AS lock_timeout_ms`);
  if (
    rows[0]?.statement_timeout_ms !==
      verifierDatabaseDeadlines.statement_timeout ||
    rows[0]?.lock_timeout_ms !== verifierDatabaseDeadlines.lock_timeout
  )
    throw Error('UNBOUNDED_VERIFIER_DATABASE_SESSION');
}

/** pg-pool waits for this hook before making a new connection available. */
export async function initializeVerifierDatabaseSession(
  session: VerifierDatabaseSession
) {
  await session.query('SET ROLE baci_experience_verifier');
  await session.query("SET statement_timeout = '2s'");
  await session.query("SET lock_timeout = '1s'");
  await verifyVerifierDatabaseRole(session);
  await verifyVerifierDatabaseDeadlines(session);
}
