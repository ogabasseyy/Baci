import 'server-only';
import { checkServerIdentity } from 'node:tls';
import { Client } from 'pg';
import type { CacheInvalidationWriterRuntime } from '@/schemas/cache-invalidation-writer-runtime';

const VERIFY_SESSION_SQL = `SELECT current_database() AS database_name,
  SESSION_USER AS login_name, CURRENT_USER AS role_name,
  (NOT role.rolsuper AND NOT role.rolbypassrls AND NOT role.rolcreaterole
    AND NOT role.rolcreatedb AND NOT role.rolreplication
    AND pg_catalog.pg_has_role(SESSION_USER, 'baci_cache_invalidation_writer', 'MEMBER')
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members membership
      JOIN pg_catalog.pg_roles parent ON parent.oid = membership.roleid
      WHERE membership.member = role.oid AND parent.rolname <> 'baci_cache_invalidation_writer')
    AND NOT pg_catalog.has_table_privilege(SESSION_USER, 'public.cache_invalidation_outbox', 'SELECT')
    AND NOT pg_catalog.has_table_privilege(SESSION_USER, 'public.cache_invalidation_outbox', 'INSERT')
    AND NOT pg_catalog.has_table_privilege(SESSION_USER, 'public.cache_invalidation_outbox', 'UPDATE')
    AND NOT pg_catalog.has_table_privilege(SESSION_USER, 'public.cache_invalidation_outbox', 'DELETE')
    AND pg_catalog.has_function_privilege(SESSION_USER, 'public.claim_cache_invalidations(integer,text)', 'EXECUTE')
    AND pg_catalog.has_function_privilege(SESSION_USER, 'public.finish_cache_invalidation(uuid,text,text,bigint,uuid,boolean,text,integer)', 'EXECUTE')
    AND pg_catalog.has_function_privilege(SESSION_USER, 'public.has_cache_invalidation_dead_letters()', 'EXECUTE')) AS safe,
  EXISTS(SELECT 1 FROM pg_catalog.pg_stat_ssl WHERE pid = pg_catalog.pg_backend_pid() AND ssl) AS tls
  FROM pg_catalog.pg_roles role WHERE role.rolname = SESSION_USER`;

export class CacheInvalidationWriterError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'CacheInvalidationWriterError';
    this.code = code;
  }
}

export async function withVerifiedCacheInvalidationClient<T>(
  config: CacheInvalidationWriterRuntime,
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
    application_name: 'baci-cache-invalidation-writer',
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
      throw new CacheInvalidationWriterError(
        'INVALID_WRITER_SESSION',
        'Cache invalidation writer session failed least-privilege or TLS verification'
      );
    }

    return await fn(client);
  } catch (error) {
    if (error instanceof CacheInvalidationWriterError) {
      throw error;
    }
    throw new CacheInvalidationWriterError(
      'WRITER_UNAVAILABLE',
      'Cache invalidation writer is unavailable'
    );
  } finally {
    await client.end().catch(() => undefined);
  }
}
