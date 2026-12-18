import type { IncomingMessage } from 'node:http';
import type { Pool } from 'pg';
import { z } from 'zod';
import {
  BUILDER_PILOT_ISSUER,
  BUILDER_PILOT_RESOURCE,
} from '../../src/lib/builder-connector/resource.ts';
import { createLinkedEditRunner } from './edit-runner.ts';
import { matchesPilotConnection } from './matches-pilot-connection.ts';
import { createBuilderOnboarding } from './onboarding-receipt.ts';
import { createOpaqueVault } from './opaque-vault.ts';
import type {
  BuilderPilotTarget,
  ReadEnrolledPilotTarget,
} from './pilot-policy.ts';
import { createBuilderProvider, type ProviderSettings } from './provider.ts';
import { createBuilderAuthHandler } from './server.ts';
import { createLinkedSessionService } from './session-service.ts';
import { createSessionVault } from './session-vault.ts';
import { createAuthStorage } from './storage.ts';
import { createUpstreamOAuth } from './upstream-client.ts';
import { getLinkedUser } from './user-client.ts';
/** Explicit composition only. Importing this module starts no server or connection. */
export async function createBuilderAuthRuntime(settings: {
  pool: Pool;
  provider: ProviderSettings;
  vault: { activeKeyId: string; keys: ReadonlyMap<string, Uint8Array> };
  upstream: {
    issuer: string;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
  };
  supabase: { url: string; anonKey: string };
  connectionTtlSeconds: number;
  pilot?: BuilderPilotTarget;
  readEnrolledTarget?: ReadEnrolledPilotTarget;
  onboarding?: {
    key: string;
    email: string;
    selfService?: boolean;
    enrollmentId: string;
    notBefore: number;
    provision: (actorUserId: string, accessToken: string) => Promise<string>;
  };
  authenticateDisconnect: (request: IncomingMessage) => Promise<string>;
}) {
  const pilot = settings.pilot
    ? {
        actorUserId: z.uuid().parse(settings.pilot.actorUserId),
        merchantId: z.uuid().parse(settings.pilot.merchantId),
      }
    : undefined;
  const canonicalIssuer = settings.provider.issuer === BUILDER_PILOT_ISSUER;
  const canonicalResource =
    settings.provider.resource === BUILDER_PILOT_RESOURCE;
  if (
    pilot
      ? !canonicalIssuer || !canonicalResource
      : canonicalIssuer || canonicalResource
  )
    throw new Error('Invalid builder pilot issuer or resource');
  const { onboarding, readEnrolledTarget } = settings;
  if (onboarding && (!pilot || !readEnrolledTarget))
    throw new Error('Invalid builder onboarding binding');
  if (
    onboarding &&
    (settings.provider.cookieKeys.includes(onboarding.key) ||
      settings.provider.jwks.keys.some(
        (jwk) => 'd' in jwk && jwk.d === onboarding.key
      ) ||
      settings.upstream.clientSecret === onboarding.key)
  )
    throw new Error('Builder keys must be separate');
  const check = await settings.pool.query<{
    role: string;
    member: boolean;
    unsafe: boolean;
  }>(
    `SELECT current_user AS role,pg_has_role(current_user,'authenticated','MEMBER') AS member,(SELECT rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb FROM pg_roles WHERE rolname=current_user) AS unsafe`
  );
  if (
    check.rows[0]?.role !== 'baci_builder_auth_storage' ||
    check.rows[0].member ||
    check.rows[0].unsafe
  )
    throw new Error('Unsafe builder auth database role');
  if (
    new URL(settings.supabase.url).origin !==
      new URL(settings.upstream.issuer).origin ||
    settings.upstream.redirectUri !==
      `${settings.provider.issuer}/upstream/callback`
  )
    throw new Error('Invalid upstream binding');
  for (const key of settings.vault.keys.values()) {
    const encoded = Buffer.from(key).toString('base64url');
    if (
      settings.provider.cookieKeys.includes(encoded) ||
      settings.provider.jwks.keys.some(
        (jwk) => 'd' in jwk && jwk.d === encoded
      ) ||
      settings.upstream.clientSecret === encoded ||
      onboarding?.key === encoded
    )
      throw new Error('Builder keys must be separate');
  }
  const storage = createAuthStorage(
    settings.pool,
    createSessionVault(settings.vault),
    createOpaqueVault(settings.vault.activeKeyId, settings.vault.keys),
    pilot,
    readEnrolledTarget
  );
  const onboardingFlow = onboarding
    ? createBuilderOnboarding({
        storage,
        issuer: settings.provider.issuer,
        webOrigin: 'https://usebaci.com',
        key: onboarding.key,
        email: onboarding.email,
        selfService: onboarding.selfService,
        enrollmentId: onboarding.enrollmentId,
        notBefore: onboarding.notBefore,
      })
    : undefined;
  const upstream = await createUpstreamOAuth(settings.upstream);
  const provider = createBuilderProvider(
    settings.provider,
    storage,
    pilot,
    settings.readEnrolledTarget
  );
  const readConnection: typeof storage.readConnection = async (id) => {
    const row = await storage.readConnection(id);
    return row &&
      (!pilot ||
        (await matchesPilotConnection(row, pilot, settings.readEnrolledTarget)))
      ? row
      : null;
  };
  const resolveSession = createLinkedSessionService({
    storage,
    refresh: upstream.refresh,
    verifyUser: async (token) =>
      (await getLinkedUser(settings.supabase, token)).actorUserId,
  });
  const resolveLinkedAccessToken: typeof resolveSession = async (
    identity,
    minimumValidityMs
  ) => {
    if (pilot && !(await readConnection(identity.connectionId)))
      throw new Error('Reconnect Baci to continue.');
    return resolveSession(identity, minimumValidityMs);
  };
  const handler = createBuilderAuthHandler({
    provider,
    storage,
    upstream,
    issuer: settings.provider.issuer,
    resource: settings.provider.resource,
    supabase: settings.supabase,
    connectionTtlSeconds: settings.connectionTtlSeconds,
    authenticateDisconnect: settings.authenticateDisconnect,
    pilot,
    readEnrolledTarget,
    ...(onboarding && onboardingFlow && readEnrolledTarget
      ? {
          createOnboardingStart: onboardingFlow.createOnboardingStart,
          handleOnboardingReceipt: onboardingFlow.handleReceipt,
          verifyApprovedOnboarding: async ({
            subject,
            accessToken,
            state,
            clientId,
          }) => {
            const identity = onboarding.selfService
              ? await getLinkedUser(settings.supabase, accessToken)
              : null;
            if (
              identity &&
              (identity.user.id !== subject ||
                !identity.user.email_confirmed_at ||
                !identity.user.email)
            )
              throw Error('Invalid onboarding identity');
            if (
              !(await onboardingFlow.takeApprovedReceipt(
                {
                  subject,
                  state,
                  clientId,
                },
                identity?.user.email?.toLowerCase()
              ))
            )
              return null;
            const merchantId = await onboarding.provision(subject, accessToken);
            const target = await readEnrolledTarget(subject);
            return target?.actorUserId === subject &&
              target.merchantId === merchantId
              ? merchantId
              : null;
          },
        }
      : {}),
  });
  return {
    handler,
    readConnection,
    resolveLinkedAccessToken,
    editRunner: createLinkedEditRunner({
      listConnections: async (after, limit) =>
        storage.listActiveEditConnections(
          after,
          limit,
          await settings.readEnrolledTarget?.(),
          onboarding?.selfService
        ),
      readConnection,
      resolveLinkedAccessToken,
      resolveUser: (token) => getLinkedUser(settings.supabase, token),
    }),
  };
}
