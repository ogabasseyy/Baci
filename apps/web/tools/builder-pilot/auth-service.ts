import { X509Certificate } from 'node:crypto';
import { createPilotAuthPool } from '../builder-auth/pilot-pool.ts';
import { createBuilderAuthRuntime } from '../builder-auth/runtime.ts';
import { authDatabaseDeadlines } from './auth-database-deadlines';
import {
  createEnrolledPilotStore,
  type ProvisionPilotDraft,
} from './enrolled-store.ts';
import type { parseProductionAuthConfig } from './production-config.ts';
import { verifyProductionAuthDatabaseRole } from './production-role.ts';

type AuthConfig = ReturnType<typeof parseProductionAuthConfig>;
const defaultDependencies = {
  createPool: createPilotAuthPool,
  verifyRole: verifyProductionAuthDatabaseRole,
  createRuntime: createBuilderAuthRuntime,
};

export async function openPilotAuth(
  config: AuthConfig,
  ca: string,
  deps = defaultDependencies,
  provisionDraft?: ProvisionPilotDraft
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
    const onboarding = config.onboarding;
    if (onboarding && !provisionDraft)
      throw Error('MISSING_PILOT_DRAFT_PROVISIONER');
    const enrolled =
      onboarding && provisionDraft
        ? createEnrolledPilotStore(
            pool,
            config.supabase,
            {
              enrollmentId: onboarding.enrollmentId,
              notBefore: onboarding.notBefore,
              email: onboarding.email,
              businessName: onboarding.businessName,
              requestedSlug: onboarding.requestedSlug,
            },
            config.pilot.actorUserId,
            provisionDraft
          )
        : undefined;
    const authRuntime = await deps.createRuntime({
      pool,
      pilot: config.pilot,
      ...(onboarding && enrolled
        ? {
            readEnrolledTarget: enrolled.readTarget,
            onboarding: {
              key: onboarding.key,
              enrollmentId: onboarding.enrollmentId,
              notBefore: onboarding.notBefore,
              email: onboarding.email,
              provision: enrolled.provision,
            },
          }
        : {}),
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
      readEnrolledTarget: enrolled?.readTarget,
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
