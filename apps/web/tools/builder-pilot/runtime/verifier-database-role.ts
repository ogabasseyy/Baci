import type { ClientBase } from 'pg';

type VerifierDatabaseSession = Pick<ClientBase, 'query'>;

export const verifierDatabaseDeadlines = {
  connectionTimeoutMillis: 3000,
  statement_timeout: 2000,
  lock_timeout: 1000,
  query_timeout: 3000,
} as const;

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

export async function verifyVerifierDatabaseRole(
  session: VerifierDatabaseSession
) {
  const check = await session.query<{
    login: string;
    role: string;
    unsafe: boolean;
    target_unsafe: boolean;
    target_memberships: boolean;
    authenticated_member: boolean;
    verifier_member: boolean;
    extra_memberships: boolean;
  }>(`SELECT session_user AS login, current_user AS role,
    COALESCE((SELECT rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit OR NOT rolcanlogin FROM pg_catalog.pg_roles WHERE rolname=session_user), true) AS unsafe,
    COALESCE((SELECT rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit OR rolcanlogin FROM pg_catalog.pg_roles WHERE rolname=current_user), true) AS target_unsafe,
    EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=(SELECT oid FROM pg_catalog.pg_roles WHERE rolname=current_user)) AS target_memberships,
    pg_has_role(session_user,'authenticated','MEMBER') AS authenticated_member,
    pg_has_role(session_user,'baci_experience_verifier','MEMBER') AS verifier_member,
    EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles r ON r.oid=m.roleid WHERE m.member=(SELECT oid FROM pg_catalog.pg_roles WHERE rolname=session_user) AND r.rolname<>'baci_experience_verifier') AS extra_memberships`);
  const principal = check.rows[0];
  if (
    principal?.login !== 'baci_experience_verifier_login' ||
    principal.role !== 'baci_experience_verifier' ||
    principal.unsafe !== false ||
    principal.target_unsafe !== false ||
    principal.target_memberships !== false ||
    principal.authenticated_member !== false ||
    principal.verifier_member !== true ||
    principal.extra_memberships !== false
  )
    throw Error('UNSAFE_VERIFIER_DATABASE_SESSION');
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
