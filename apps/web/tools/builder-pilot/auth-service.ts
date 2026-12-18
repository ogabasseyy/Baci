import { X509Certificate } from 'node:crypto';
import { createPilotAuthPool } from '../builder-auth/pilot-pool.ts';
import { createBuilderAuthRuntime } from '../builder-auth/runtime.ts';
import { selfServiceId } from '../builder-auth/self-service-id.ts';
import { getLinkedUser } from '../builder-auth/user-client.ts';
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
    const legacy =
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
    const allocation = (actor: string, email: string) => {
      if (!onboarding || !provisionDraft) throw Error('Missing provisioning');
      const id = selfServiceId(onboarding.enrollmentId, actor);
      return createEnrolledPilotStore(
        pool,
        config.supabase,
        {
          enrollmentId: id,
          notBefore: onboarding.notBefore,
          email,
          businessName: 'My private store',
          requestedSlug: `store-${id}`,
        },
        config.pilot.actorUserId,
        provisionDraft
      );
    };
    const enrolled =
      onboarding?.selfService && legacy
        ? {
            async readTarget(actor?: string) {
              const old = await legacy.readTarget();
              if (!actor || old?.actorUserId === actor) return old;
              return allocation(actor, onboarding.email).readTarget();
            },
            async provision(actor: string, token: string) {
              const { user } = await getLinkedUser(config.supabase, token);
              if (user.id !== actor || !user.email_confirmed_at || !user.email)
                throw Error('Unverified owner');
              const email = user.email.toLowerCase();
              return (
                email === onboarding.email ? legacy : allocation(actor, email)
              ).provision(actor, token);
            },
          }
        : legacy;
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
              ...(onboarding.selfService ? { selfService: true } : {}),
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
