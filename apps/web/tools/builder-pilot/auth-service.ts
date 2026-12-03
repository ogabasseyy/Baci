import { X509Certificate } from 'node:crypto';
import { createPilotAuthPool } from '../builder-auth/pilot-pool.ts';
import { createBuilderAuthRuntime } from '../builder-auth/runtime.ts';
import type { parseProductionAuthConfig } from './production-config.ts';
import {
  authDatabaseDeadlines,
  verifyProductionAuthDatabaseRole,
} from './production-role.ts';

type AuthConfig = ReturnType<typeof parseProductionAuthConfig>;
const defaultDependencies = {
  createPool: createPilotAuthPool,
  verifyRole: verifyProductionAuthDatabaseRole,
  createRuntime: createBuilderAuthRuntime,
};

export async function openPilotAuth(
  config: AuthConfig,
  ca: string,
  deps = defaultDependencies
) {
  try {
    if (!new X509Certificate(ca).ca) throw Error();
  } catch {
    throw Error('INVALID_PILOT_AUTH_CA');
  }
  const pool = deps.createPool({
    connectionString: config.databaseUrl,
    ssl: { rejectUnauthorized: true, ca },
    options: '-c role=baci_builder_auth_storage',
    connectionTimeoutMillis: 10000,
    ...authDatabaseDeadlines,
    max: 4,
  });
  let closing: Promise<void> | undefined;
  function close() {
    closing ??= pool.end().catch(() => {
      throw Error('PILOT_AUTH_SHUTDOWN_FAILED');
    });
    return closing;
  }
  try {
    await deps.verifyRole(pool);
    const authRuntime = await deps.createRuntime({
      pool,
      pilot: config.pilot,
      provider: config.provider,
      upstream: config.upstream,
      supabase: config.supabase,
      vault: config.vault,
      connectionTtlSeconds: config.connectionTtlSeconds,
      // The signed-in Baci dashboard handles disconnect under its existing RLS policy.
      authenticateDisconnect: () =>
        Promise.reject(Error('DISCONNECT_UNAVAILABLE')),
    });
    return {
      authRuntime,
      jwks: {
        keys: config.provider.jwks.keys.map(({ kty, crv, x, y, alg, kid }) => ({
          kty,
          crv,
          x,
          y,
          alg,
          kid,
        })),
      },
      close,
    };
  } catch (error) {
    await close();
    if (
      error instanceof Error &&
      (error.message === 'UNSAFE_AUTH_DATABASE_SESSION' ||
        error.message === 'UNBOUNDED_AUTH_DATABASE_SESSION')
    )
      throw Error(error.message);
    throw Error('PILOT_AUTH_STARTUP_FAILED');
  }
}
