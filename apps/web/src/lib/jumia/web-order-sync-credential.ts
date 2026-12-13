import 'server-only';
import { JumiaTokenResponseSchema } from '@/schemas/jumia/auth';
import { getJumiaBaseUrl, type JumiaEnvironment } from './helpers';
import { JumiaApiError } from './jumia-api-error';
import { waitForJumiaRequestSlot } from './jumia-rate-limiter';
import {
  type JumiaOAuthOrderScope,
  readJumiaOAuthOrderAuthority,
} from './web-order-oauth-scope';

type ScopeFields = Readonly<{
  merchantId: string;
  integrationId: string;
  shopId: string;
  countryCode: string | null;
  marketplaceKey: string | null;
  authorizationId: string | null;
  environment: JumiaEnvironment;
}>;

export type JumiaWebOrderCredentialScope = ScopeFields &
  (
    | Readonly<{ oauthAuthority?: never }>
    | Readonly<{
        authorizationId: null;
        countryCode: null;
        marketplaceKey: 'oauth';
        oauthAuthority: JumiaOAuthOrderScope;
      }>
  );

export function isExactJumiaWebOrderScope(
  expected: JumiaWebOrderCredentialScope,
  actual: ScopeFields | null | undefined
) {
  if (
    !actual ||
    actual.merchantId !== expected.merchantId ||
    actual.integrationId !== expected.integrationId ||
    actual.shopId !== expected.shopId ||
    actual.countryCode !== expected.countryCode ||
    actual.marketplaceKey !== expected.marketplaceKey ||
    actual.authorizationId !== expected.authorizationId ||
    actual.environment !== expected.environment
  )
    return false;
  const authority = readJumiaOAuthOrderAuthority(actual);
  const expectedAuthority = expected.oauthAuthority;
  if (expectedAuthority === undefined) return authority === undefined;
  return (
    !!authority &&
    authority.shopId === expectedAuthority.shopId &&
    authority.familyId === expectedAuthority.familyId &&
    authority.credentialVersion === expectedAuthority.credentialVersion &&
    authority.orderCountries.length ===
      expectedAuthority.orderCountries.length &&
    authority.orderCountries.every(
      (country, index) => country === expectedAuthority.orderCountries[index]
    )
  );
}

export type JumiaWebOrderCredential = Readonly<{
  scope: JumiaWebOrderCredentialScope;
  version: string;
  accessToken: string | null;
  tokenExpiresAt: number | null;
}>;

const MAX_NATIVE_ORDER_BEARER_LENGTH = 8192;
export function isJumiaNativeOrderBearer(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_NATIVE_ORDER_BEARER_LENGTH &&
    /^[\w.~+/-]+=*$/.test(value)
  );
}

type OAuthRefreshLease = Readonly<{
  clientId: string;
  refreshToken: string;
  releaseBeforeSend: () => Promise<void>;
  persistConfirmed: (credentials: {
    accessToken: string;
    refreshToken: string;
    tokenExpiresAt: number;
  }) => Promise<string | null>;
}>;

export type JumiaWebOAuthRefreshPorts = {
  /** Must durably fence this exact credential version until proven safe to
   * release or committed; may never dispatch or time-expire into a replay. */
  prepareOAuthRefresh: (
    scope: JumiaWebOrderCredentialScope,
    version: string,
    signal: AbortSignal
  ) => Promise<OAuthRefreshLease | null>;
  sendTokenRefresh: (url: string, init: RequestInit) => Promise<Response>;
};

export async function refreshJumiaWebOAuthCredential(
  credential: JumiaWebOrderCredential,
  jobSignal: AbortSignal,
  ports: JumiaWebOAuthRefreshPorts
): Promise<JumiaWebOrderCredential> {
  const { scope, version } = credential;
  if ('oauthAuthority' in scope)
    throw new JumiaApiError(503, 'Native OAuth credential refresh held');
  if (scope.authorizationId !== null) {
    throw new JumiaApiError(503, 'Self Authorization refresh held');
  }

  const signal = AbortSignal.any([jobSignal, AbortSignal.timeout(30_000)]);
  let lease: OAuthRefreshLease | null = null;
  let attempted = false;
  try {
    if (signal.aborted) throw new Error('Cancelled');
    lease = await ports.prepareOAuthRefresh(scope, version, signal);
    if (
      !lease ||
      signal.aborted ||
      !lease.clientId.trim() ||
      !lease.refreshToken.trim()
    ) {
      throw new Error('Refresh not ready');
    }
    const url = `${getJumiaBaseUrl(scope.environment)}/token`;
    const init: RequestInit = {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: lease.clientId,
        refresh_token: lease.refreshToken,
      }),
      redirect: 'error',
      cache: 'no-store',
      signal,
    };
    await waitForJumiaRequestSlot(`web-order-sync-token:${scope.merchantId}`);
    if (signal.aborted) throw new Error('Cancelled');
    attempted = true;
    const response = await ports.sendTokenRefresh(url, init);
    if (signal.aborted || !response.ok || response.redirected)
      throw new Error('Token outcome unconfirmed');
    const parsed = JumiaTokenResponseSchema.safeParse(await response.json());
    if (
      !parsed.success ||
      signal.aborted ||
      !/^[\w.~+/-]+=*$/.test(parsed.data.access_token)
    ) {
      throw new Error('Token outcome unconfirmed');
    }
    const tokenExpiresAt = Date.now() + parsed.data.expires_in * 1000;
    if (
      !Number.isSafeInteger(tokenExpiresAt) ||
      !Number.isFinite(new Date(tokenExpiresAt).getTime())
    ) {
      throw new Error('Invalid token expiry');
    }
    const nextVersion = await lease.persistConfirmed({
      accessToken: parsed.data.access_token,
      refreshToken: parsed.data.refresh_token ?? lease.refreshToken,
      tokenExpiresAt,
    });
    if (!nextVersion || nextVersion === version)
      throw new Error('Token receipt unconfirmed');
    return {
      scope,
      version: nextVersion,
      accessToken: parsed.data.access_token,
      tokenExpiresAt,
    };
  } catch {
    if (attempted) {
      // Do not release the old credential version on timeout, abort, malformed
      // response, or lost persistence acknowledgement. Recovery must settle it.
      throw new JumiaApiError(
        503,
        'OAuth refresh attempted; unconfirmed outcome held'
      );
    }
    if (lease) {
      try {
        await lease.releaseBeforeSend();
      } catch {
        // Lost release acknowledgement also fails closed.
      }
    }
    throw new JumiaApiError(503, 'OAuth refresh not attempted');
  }
}
