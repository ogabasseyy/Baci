import type { JumiaClient } from '@/lib/jumia/client';
import { verifyJumiaSingleMarketplaceScope } from '@/lib/jumia/verify-jumia-single-marketplace-scope';

export type JumiaUpdateOAuthScopeResult =
  | { ok: true }
  | {
      ok: false;
      reason: 'provider_unavailable' | 'multiple_business_clients';
    };

const checkRetainedScope = Symbol('check retained product-update scope');

export type RetainedJumiaUpdateOAuthScope = Readonly<{
  [checkRetainedScope]: (
    candidate: JumiaClient
  ) => Promise<JumiaUpdateOAuthScopeResult>;
}>;

/** Share only the strict result from this already bound client and request.
 * This is not a permit: the retained transport still fences every feed by
 * its original deadline, credential and signal, and reserves for each send.
 */
export function createRetainedJumiaUpdateOAuthScope(
  client: JumiaClient,
  signal: AbortSignal
): RetainedJumiaUpdateOAuthScope {
  const { merchantId, integrationId, shopId, marketplaceKey, countryCode } =
    client;
  const destination = Object.freeze({
    shopId,
    marketplaceKey,
    getShops: () => client.getShops(),
  });
  let proof: Promise<JumiaUpdateOAuthScopeResult> | undefined;
  const unavailable = Object.freeze({
    ok: false as const,
    reason: 'provider_unavailable' as const,
  });
  const current = (candidate: JumiaClient) =>
    !signal.aborted &&
    candidate === client &&
    candidate.merchantId === merchantId &&
    candidate.integrationId === integrationId &&
    candidate.shopId === shopId &&
    candidate.marketplaceKey === marketplaceKey &&
    candidate.countryCode === countryCode;

  return Object.freeze({
    async [checkRetainedScope](candidate: JumiaClient) {
      if (!current(candidate)) return unavailable;
      proof ??= verifyUpdateShop(destination).then((scope) =>
        Object.freeze(scope)
      );
      const scope = await proof;
      return current(candidate) ? scope : unavailable;
    },
  });
}

export function verifyJumiaUpdateOAuthScope(
  client: JumiaClient,
  retainedScope?: RetainedJumiaUpdateOAuthScope
): Promise<JumiaUpdateOAuthScopeResult> {
  return retainedScope
    ? retainedScope[checkRetainedScope](client)
    : verifyUpdateShop(client);
}

/**
 * OAuth integrations emit no business-client selector, so the status/price
 * payloads cannot address one marketplace of many. Require provider proof
 * of a single active business client before pushing.
 */
async function verifyUpdateShop(
  client: Pick<JumiaClient, 'shopId' | 'marketplaceKey' | 'getShops'>
): Promise<JumiaUpdateOAuthScopeResult> {
  if (client.marketplaceKey?.trim() !== 'oauth') {
    return { ok: true };
  }
  const scope = await verifyJumiaSingleMarketplaceScope(client, {
    strictOAuth: true,
  });
  if (scope.ok) {
    return { ok: true };
  }
  return {
    ok: false,
    reason:
      scope.reason === 'provider_unavailable'
        ? 'provider_unavailable'
        : 'multiple_business_clients',
  };
}

export async function getJumiaOAuthScopeError(
  client: JumiaClient,
  feedLabel: 'Status' | 'Price',
  retainedScope?: RetainedJumiaUpdateOAuthScope
): Promise<string | null> {
  const scope = await verifyJumiaUpdateOAuthScope(client, retainedScope);
  if (scope.ok) {
    return null;
  }
  if (scope.reason === 'provider_unavailable') {
    return `${feedLabel} update skipped: unable to verify the Jumia shop marketplace scope. Try again.`;
  }
  return `${feedLabel} update skipped: Jumia ${feedLabel.toLowerCase()} updates cannot target a selected marketplace when the OAuth shop exposes multiple business clients.`;
}
