import 'server-only';
import { checkServerIdentity } from 'node:tls';
import { Client } from 'pg';
import type { DomainLifecycleWriterRuntime } from '@/schemas/domain-lifecycle-writer-runtime';

const VERIFY_SESSION_SQL = `SELECT current_database() AS database_name,
  SESSION_USER AS login_name, CURRENT_USER AS role_name,
  (NOT role.rolsuper AND NOT role.rolbypassrls AND NOT role.rolcreaterole
    AND NOT role.rolcreatedb AND NOT role.rolreplication
    AND pg_catalog.pg_has_role(SESSION_USER, 'baci_domain_lifecycle_writer', 'MEMBER')
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members membership
      JOIN pg_catalog.pg_roles parent ON parent.oid = membership.roleid
      WHERE membership.member = role.oid AND parent.rolname <> 'baci_domain_lifecycle_writer')
    AND NOT pg_catalog.has_table_privilege(SESSION_USER, 'public.domain_provider_bindings', 'SELECT')
    AND NOT pg_catalog.has_table_privilege(SESSION_USER, 'public.domain_provider_bindings', 'INSERT')
    AND NOT pg_catalog.has_table_privilege(SESSION_USER, 'public.domain_provider_bindings', 'UPDATE')
    AND NOT pg_catalog.has_table_privilege(SESSION_USER, 'public.domain_provider_bindings', 'DELETE')
    AND NOT pg_catalog.has_table_privilege(SESSION_USER, 'public.domains', 'SELECT')
    AND NOT pg_catalog.has_table_privilege(SESSION_USER, 'public.domains', 'INSERT')
    AND NOT pg_catalog.has_table_privilege(SESSION_USER, 'public.domains', 'UPDATE')
    AND NOT pg_catalog.has_table_privilege(SESSION_USER, 'public.domains', 'DELETE')
    AND pg_catalog.has_function_privilege(SESSION_USER, 'domain_lifecycle_private.claim_due_domain_bindings(integer,integer)', 'EXECUTE')
    AND pg_catalog.has_function_privilege(SESSION_USER, 'domain_lifecycle_private.record_domain_provider_result(uuid,uuid,text,text,text,text,jsonb,integer)', 'EXECUTE')
    AND pg_catalog.has_function_privilege(SESSION_USER, 'domain_lifecycle_private.advance_domain_to_verifying_routing(uuid,uuid)', 'EXECUTE')
    AND pg_catalog.has_function_privilege(SESSION_USER, 'domain_lifecycle_private.commit_domain_active(uuid,uuid)', 'EXECUTE')
    AND pg_catalog.has_function_privilege(SESSION_USER, 'domain_lifecycle_private.withdraw_domain_verifying_routing(uuid,uuid)', 'EXECUTE')
    AND pg_catalog.has_function_privilege(SESSION_USER, 'domain_lifecycle_private.finalize_domain_deletion(uuid,uuid,boolean)', 'EXECUTE')
    AND pg_catalog.has_function_privilege(SESSION_USER, 'domain_lifecycle_private.list_active_saas_purge_targets(uuid)', 'EXECUTE')) AS safe,
  EXISTS(SELECT 1 FROM pg_catalog.pg_stat_ssl WHERE pid = pg_catalog.pg_backend_pid() AND ssl) AS tls
  FROM pg_catalog.pg_roles role WHERE role.rolname = SESSION_USER`;

export class DomainLifecycleWriterError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'DomainLifecycleWriterError';
    this.code = code;
  }
}

export async function withVerifiedDomainLifecycleClient<T>(
  config: DomainLifecycleWriterRuntime,
  fn: (client: Client) => Promise<T>
): Promise<T> {
  const tlsServerName = config.database.tlsServerName;
  const client = new Client({
    host: config.database.host,
    port: config.database.port,
    database: config.database.name,
    user: config.database.login,
    password: config.database.password,
    ssl: {
      rejectUnauthorized: true,
      ca: config.database.certificateAuthority,
      ...(tlsServerName
        ? {
            checkServerIdentity: (_host, cert) =>
              checkServerIdentity(tlsServerName, cert),
          }
        : {}),
    },
    connectionTimeoutMillis: 4000,
    query_timeout: 5000,
    statement_timeout: 4000,
    lock_timeout: 2000,
    options: '-c search_path=pg_catalog',
    application_name: 'baci-domain-lifecycle-writer',
  });

  try {
    await client.connect();
    const check = await client.query<{
      database_name: string;
      login_name: string;
      role_name: string;
      safe: boolean;
      tls: boolean;
    }>(VERIFY_SESSION_SQL);
    const session = check.rows[0];
    if (
      check.rows.length !== 1 ||
      !session ||
      session.database_name !== config.database.name ||
      session.login_name !== config.database.login ||
      session.role_name !== config.database.login ||
      session.safe !== true ||
      session.tls !== true
    ) {
      throw new DomainLifecycleWriterError(
        'INVALID_WRITER_SESSION',
        'Domain lifecycle writer session failed least-privilege or TLS verification'
      );
    }

    return await fn(client);
  } catch (error) {
    if (error instanceof DomainLifecycleWriterError) {
      throw error;
    }
    const message =
      error instanceof Error ? error.message : 'Domain lifecycle writer failed';
    if (message.includes('stale_or_invalid_operation_id')) {
      throw new DomainLifecycleWriterError(
        'STALE_OPERATION_ID',
        'Domain operation lease is stale or invalid'
      );
    }
    if (message.includes('domain_not_ready_for_routing_verification')) {
      throw new DomainLifecycleWriterError(
        'NOT_READY_FOR_ROUTING',
        'Domain is not ready for routing verification'
      );
    }
    if (message.includes('domain_not_in_verifying_routing')) {
      throw new DomainLifecycleWriterError(
        'NOT_IN_VERIFYING_ROUTING',
        'Domain is not currently in verifying_routing state'
      );
    }
    throw new DomainLifecycleWriterError(
      'WRITER_UNAVAILABLE',
      'Domain lifecycle writer is unavailable'
    );
  } finally {
    await client.end().catch(() => undefined);
  }
}
