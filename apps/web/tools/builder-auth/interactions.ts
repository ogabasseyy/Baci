import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type Provider from 'oidc-provider';
import { builderInteractionMerchantId } from '../../src/schemas/builder-interaction-pending.ts';
import { createInteractionGrantFinalizer } from './interaction-grant.ts';
import {
  createInteractionState,
  getOnboardingScope,
  type PendingInteraction,
  readForm,
} from './interaction-state.ts';
import { buildConsentDecision, validateConsentPost } from './linking.ts';
import {
  type BuilderPilotTarget,
  builderPilotScopes,
  type ReadEnrolledPilotTarget,
} from './pilot-policy.ts';
import type { AuthStorage } from './storage.ts';
import type { createUpstreamOAuth } from './upstream-client.ts';
import { getLinkedUser, getOwnedMerchant } from './user-client.ts';
import { writeConsentPage } from './write-consent-page.ts';

export { readForm } from './interaction-state.ts';

export type VerifyApprovedOnboarding = (input: {
  subject: string;
  accessToken: string;
  state: string;
  clientId: string;
}) => Promise<string | null>;

export type CreateOnboardingStart = (input: {
  state: string;
  clientId: string;
  authorizationUrl: string;
}) => URL;

export function createInteractionHandler(deps: {
  provider: Provider;
  storage: AuthStorage;
  upstream: Awaited<ReturnType<typeof createUpstreamOAuth>>;
  issuer: string;
  resource: string;
  supabase: { url: string; anonKey: string; fetchImpl?: typeof fetch };
  connectionTtlSeconds: number;
  pilot?: BuilderPilotTarget;
  readEnrolledTarget?: ReadEnrolledPilotTarget;
  createOnboardingStart?: CreateOnboardingStart;
  verifyApprovedOnboarding?: VerifyApprovedOnboarding;
}) {
  if (
    !Number.isSafeInteger(deps.connectionTtlSeconds) ||
    deps.connectionTtlSeconds < 300 ||
    deps.connectionTtlSeconds > 2592000
  )
    throw new Error('Invalid connection lifetime');
  const { provider, storage, upstream } = deps;
  const { put, take, clear } = createInteractionState(storage);
  const { finishConsent, declineConsent } = createInteractionGrantFinalizer(
    deps,
    clear
  );
  return async function handle(
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<boolean> {
    const url = new URL(req.url ?? '/', deps.issuer);
    if (url.pathname === '/onboarding/cancel' && req.method === 'GET') {
      const pending = await take(req);
      if (
        !deps.createOnboardingStart ||
        pending.stage !== 'upstream' ||
        !pending.onboardingClientId ||
        !pending.onboardingState ||
        url.searchParams.get('state') !== pending.onboardingState
      )
        throw new Error('Reconnect Baci to continue.');
      await put(res, { ...pending, stage: 'cancelled' });
      res.writeHead(303, {
        location: `/interaction/${encodeURIComponent(pending.uid)}`,
      });
      res.end();
      return true;
    }
    if (url.pathname === '/upstream/callback' && req.method === 'GET') {
      const pending = await take(req);
      if (pending.stage !== 'upstream') throw new Error('Invalid callback');
      const { subject, tokens } = await upstream.complete(
        url,
        pending.transaction
      );
      const { actorUserId } = await getLinkedUser(
        deps.supabase,
        tokens.accessToken
      );
      if (actorUserId !== subject)
        throw new Error('Reconnect Baci to continue.');
      const onboardingState =
        deps.pilot && subject !== deps.pilot.actorUserId
          ? pending.onboardingState
          : undefined;
      if (
        deps.pilot &&
        subject !== deps.pilot.actorUserId &&
        (!onboardingState ||
          url.searchParams.get('state') !== onboardingState ||
          !pending.onboardingClientId ||
          !deps.verifyApprovedOnboarding)
      )
        throw new Error('Reconnect Baci to continue.');
      await put(res, {
        ...pending,
        subject,
        tokens,
        onboardingState,
        csrf: randomBytes(32).toString('base64url'),
        stage: 'consent',
      });
      res.writeHead(303, {
        location: `/interaction/${encodeURIComponent(pending.uid)}`,
      });
      res.end();
      return true;
    }
    const match = /^\/interaction\/([^/]+)$/.exec(url.pathname);
    if (!match) return false;
    const details = await provider.interactionDetails(req, res);
    if (details.uid !== match[1] || details.params.resource !== deps.resource)
      throw new Error('Invalid builder interaction');
    const requestedScopes = String(details.params.scope ?? '')
      .split(' ')
      .filter((s) => s.startsWith('storefront.'));
    if (
      !requestedScopes.includes('storefront.read') ||
      requestedScopes.some(
        (s) =>
          !(
            deps.pilot
              ? builderPilotScopes
              : ['storefront.read', 'storefront.write', 'storefront.publish']
          ).includes(s)
      )
    )
      throw new Error('Invalid builder scope');
    const onboardingScope = getOnboardingScope(details.params.scope);
    const clientId = String(details.params.client_id ?? '');
    let pending: PendingInteraction;
    if (req.method === 'GET') {
      let existing: PendingInteraction | undefined;
      try {
        existing = await take(req);
      } catch {
        /* Expired or absent browser transaction: start fresh. */
      }
      if (
        !existing ||
        existing.uid !== details.uid ||
        existing.stage === 'upstream'
      ) {
        const { url: location, transaction } = await upstream.begin();
        const start =
          deps.pilot &&
          deps.verifyApprovedOnboarding &&
          onboardingScope &&
          clientId
            ? deps.createOnboardingStart?.({
                state: transaction.state,
                clientId,
                authorizationUrl: location.href,
              })
            : undefined;
        await put(res, {
          uid: details.uid,
          transaction,
          stage: 'upstream',
          ...(start
            ? {
                onboardingClientId: clientId,
                onboardingState: transaction.state,
                onboardingScope,
              }
            : {}),
        });
        res.writeHead(303, { location: (start ?? location).href });
        res.end();
        return true;
      }
      pending = existing;
    } else {
      // Never restart a mutation or accept consent belonging to another flow.
      pending = await take(req);
    }
    if (pending.stage === 'cancelled') {
      if (
        req.method !== 'GET' ||
        !deps.pilot ||
        pending.uid !== details.uid ||
        !onboardingScope ||
        pending.onboardingScope !== onboardingScope ||
        pending.onboardingClientId !== clientId
      )
        throw new Error('Reconnect Baci to continue.');
      await declineConsent(req, res);
      return true;
    }
    if (
      pending.uid !== details.uid ||
      pending.stage !== 'consent' ||
      !pending.tokens ||
      !pending.subject ||
      !pending.csrf ||
      (deps.pilot &&
        pending.subject !== deps.pilot.actorUserId &&
        !pending.onboardingState)
    )
      throw new Error('Reconnect Baci to continue.');
    if (pending.onboardingState) {
      if (
        req.method !== 'GET' ||
        !deps.pilot ||
        !deps.verifyApprovedOnboarding ||
        !onboardingScope ||
        pending.onboardingScope !== onboardingScope ||
        pending.onboardingClientId !== clientId
      )
        throw new Error('Reconnect Baci to continue.');

      const approvedMerchantId = await deps.verifyApprovedOnboarding({
        subject: pending.subject,
        accessToken: pending.tokens.accessToken,
        state: pending.onboardingState,
        clientId,
      });
      const enrolled =
        approvedMerchantId !== null ? null : await deps.readEnrolledTarget?.();
      const merchantId = builderInteractionMerchantId.safeParse(
        approvedMerchantId ??
          (enrolled?.actorUserId === pending.subject
            ? enrolled.merchantId
            : null)
      ).data;
      if (
        !merchantId ||
        (await getOwnedMerchant(
          deps.supabase,
          pending.tokens.accessToken,
          pending.subject,
          merchantId
        )) !== merchantId
      )
        throw new Error('Reconnect Baci to continue.');

      await finishConsent(req, res, details, pending.subject, pending.tokens, {
        scopes: ['storefront.read', 'storefront.write'],
        allowedMerchantIds: [merchantId],
        allowCreateStore: false,
      });
      return true;
    }
    const ownedMerchantId =
      (await getOwnedMerchant(
        deps.supabase,
        pending.tokens.accessToken,
        pending.subject,
        deps.pilot?.merchantId
      )) ?? null;
    if (deps.pilot && ownedMerchantId !== deps.pilot.merchantId)
      throw new Error('Reconnect Baci to continue.');
    const state = {
      actorUserId: pending.subject,
      ownedMerchantId,
      requestedScopes,
      csrf: pending.csrf,
      resource: deps.resource,
      existingStoreOnly: Boolean(deps.pilot),
    };
    if (req.method === 'GET') {
      await put(res, { ...pending, consentMerchantId: ownedMerchantId });
      writeConsentPage(res, state, url.pathname, details.params.redirect_uri);
      return true;
    }
    if (req.method !== 'POST') throw new Error('Method not allowed');
    validateConsentPost(
      req.headers.origin,
      new URL(deps.issuer).origin,
      req.headers['content-type']
    );
    if (pending.consentMerchantId !== ownedMerchantId)
      throw new Error('Consent target changed');
    const decision = buildConsentDecision(state, await readForm(req));
    if (!decision) {
      await declineConsent(req, res);
      return true;
    }
    await finishConsent(
      req,
      res,
      details,
      pending.subject,
      pending.tokens,
      decision
    );
    return true;
  };
}
