import 'server-only';
import { getJumiaBaseUrl } from '@/lib/jumia/helpers';
import { JumiaApiError } from '@/lib/jumia/jumia-api-error';
import { discoverFreshJumiaOAuthShops } from '@/lib/jumia/jumia-fresh-oauth-shops';
import {
  discardJumiaPreflightBody,
  readBoundedJumiaPreflightJson,
} from '@/lib/jumia/jumia-preflight-bounded-json';
import { sendJumiaSingleHttpsAttempt } from '@/lib/jumia/jumia-single-https-attempt';
import type { RetainedSelfAuthorizationOperations } from '@/lib/jumia/self-authorization';
import { JumiaSelfAuthorizationTokenResponseSchema } from '@/schemas/jumia';

/** Bound only by authenticated connect POST after CSRF, manage and entitlement. */
export function bindRetainedSelfAuthorization(
  expectedClientId: string,
  requestSignal: AbortSignal
): RetainedSelfAuthorizationOperations {
  // The legacy environment accessor defaults to staging; the metered branch
  // must require a configured environment and pin it across the whole exchange.
  const environment = process.env.JUMIA_ENVIRONMENT;
  if (environment !== 'production' && environment !== 'staging') {
    throw new JumiaApiError(503, 'Jumia self-authorization is not configured');
  }
  const tokenUrl = `${getJumiaBaseUrl(environment)}/token`;
  let exchanged = false;
  let fresh: { token: string; started: number; expires: number } | undefined;
  function assertCurrentClient(clientId: string) {
    if (clientId !== expectedClientId || requestSignal.aborted)
      throw new JumiaApiError(409, 'Jumia authorization is no longer current');
  }
  return {
    assertCurrentClient,
    async exchange(credentials, beforeExchange) {
      assertCurrentClient(credentials.clientId);
      if (exchanged)
        throw new JumiaApiError(
          409,
          'Jumia authorization is no longer current'
        );
      // Once a rotating exchange begins, finish reading/persisting even if
      // the browser leaves. The caller signal still prevents the later GET.
      exchanged = true;
      await beforeExchange?.();
      assertCurrentClient(credentials.clientId);
      const signal = AbortSignal.timeout(10_000);
      const started = performance.now();
      const deadline = started + 10_000;
      try {
        const response = await sendJumiaSingleHttpsAttempt(tokenUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'refresh_token',
            client_id: credentials.clientId,
            refresh_token: credentials.refreshToken,
          }).toString(),
          redirect: 'error',
          cache: 'no-store',
          signal,
        });
        if (
          response.url !== tokenUrl ||
          response.redirected ||
          response.status !== 200
        ) {
          discardJumiaPreflightBody(response.body);
          throw new JumiaApiError(
            [400, 401, 403].includes(response.status) ? response.status : 502,
            'Jumia token exchange failed'
          );
        }
        const read = await readBoundedJumiaPreflightJson(
          response,
          signal,
          () => (signal.aborted ? 0 : Math.max(0, deadline - performance.now()))
        );
        const parsed =
          read.kind === 'json'
            ? JumiaSelfAuthorizationTokenResponseSchema.safeParse(read.body)
            : undefined;
        if (!parsed?.success)
          throw new JumiaApiError(
            502,
            'Jumia returned an invalid token response'
          );
        fresh = {
          token: parsed.data.access_token,
          started,
          expires: started + parsed.data.expires_in * 1000,
        };
        return parsed.data;
      } catch (error) {
        if (error instanceof JumiaApiError) throw error;
        throw new JumiaApiError(502, 'Jumia token exchange failed');
      }
    },
    async shops(accessToken, tokenExpiresAt) {
      const issued = fresh;
      fresh = undefined;
      const now = performance.now();
      // Rotation/recovery can take time. A wall-clock rollback in that gap
      // must not revive the token, nor may a different token use this port.
      if (
        !issued ||
        accessToken !== issued.token ||
        !Number.isFinite(now) ||
        now < issued.started ||
        now >= issued.expires
      )
        throw new JumiaApiError(503, 'Jumia shop discovery is unavailable');
      const expiry = Math.min(
        tokenExpiresAt.getTime(),
        Date.now() + (issued.expires - now)
      );
      const shops = await discoverFreshJumiaOAuthShops({
        accessToken,
        tokenExpiresAt: new Date(expiry),
        environment,
        signal: requestSignal,
      });
      if (!shops)
        throw new JumiaApiError(503, 'Jumia shop discovery is unavailable');
      return shops;
    },
  };
}
