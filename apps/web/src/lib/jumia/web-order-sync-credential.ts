import 'server-only';
import { JumiaTokenResponseSchema } from '@/schemas/jumia/auth';
import { getJumiaBaseUrl, type JumiaEnvironment } from './helpers';
import { JumiaApiError } from './jumia-api-error';
import { waitForJumiaRequestSlot } from './jumia-rate-limiter';

export type JumiaWebOrderCredentialScope = Readonly<{
  merchantId: string;
  integrationId: string;
  shopId: string;
  countryCode: string | null;
  marketplaceKey: string | null;
  authorizationId: string | null;
  environment: JumiaEnvironment;
}>;

export type JumiaWebOrderCredential = Readonly<{
  scope: JumiaWebOrderCredentialScope;
  version: string;
  accessToken: string | null;
  tokenExpiresAt: number | null;
}>;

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
