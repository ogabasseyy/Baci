import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type Provider from 'oidc-provider';
import type { PendingInteraction } from './interaction-state.ts';
import type { buildConsentDecision } from './linking.ts';
import type { AuthStorage } from './storage.ts';

export function createInteractionGrantFinalizer(
  deps: {
    provider: Provider;
    storage: AuthStorage;
    resource: string;
    connectionTtlSeconds: number;
  },
  clear: (res: ServerResponse) => void
) {
  const { provider, storage } = deps;
  async function finishConsent(
    req: IncomingMessage,
    res: ServerResponse,
    details: Awaited<ReturnType<Provider['interactionDetails']>>,
    subject: string,
    tokens: NonNullable<PendingInteraction['tokens']>,
    decision: NonNullable<ReturnType<typeof buildConsentDecision>>
  ) {
    clear(res);
    // New dedicated grant on every consent. No existing browser refresh token is used.
    const grant = new provider.Grant({
      accountId: subject,
      clientId: String(details.params.client_id),
    });
    grant.addOIDCScope(String(details.params.scope ?? ''));
    grant.addResourceScope(deps.resource, decision.scopes.join(' '));
    const grantId = await grant.save();
    try {
      await storage.createConnection(
        {
          connectionId: randomUUID(),
          actorUserId: subject,
          providerGrantId: grantId,
          grantVersion: 1,
          ...decision,
          expiresAt: new Date(
            Date.now() + deps.connectionTtlSeconds * 1000
          ).toISOString(),
        },
        tokens
      );
      await provider.interactionFinished(
        req,
        res,
        { login: { accountId: subject }, consent: { grantId } },
        { mergeWithLastSubmission: false }
      );
    } catch {
      await new storage.providerAdapter('Grant').revokeByGrantId(grantId);
      throw new Error('Reconnect Baci to continue.');
    }
  }
  async function declineConsent(req: IncomingMessage, res: ServerResponse) {
    clear(res);
    await provider.interactionFinished(
      req,
      res,
      { error: 'access_denied', error_description: 'Connection declined' },
      { mergeWithLastSubmission: false }
    );
  }
  return { finishConsent, declineConsent };
}
