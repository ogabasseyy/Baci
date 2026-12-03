import 'server-only';
import { type JumiaShop, JumiaShopsResponseSchema } from '@/schemas/jumia';
import { getJumiaBaseUrl, type JumiaEnvironment } from './helpers';
import {
  discardJumiaPreflightBody,
  readBoundedJumiaPreflightJson,
} from './jumia-preflight-bounded-json';
import { reserveJumiaRequestSlot } from './jumia-quota-client';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';

const MAX_DISCOVERY_MS = 10_000;

/** Source-only cutover. Authenticated OAuth flows keep their legacy path for now. */
export function isJumiaFreshOAuthShopQuotaSelected(): boolean {
  return false;
}

/**
 * One quota-bound read with the existing fresh access token, never a stored
 * connection or refresh token. Only call after a successful authorized code
 * exchange, with the exact same server-resolved environment.
 */
export async function discoverFreshJumiaOAuthShops({
  accessToken,
  environment,
  signal: callerSignal,
  tokenExpiresAt,
}: Readonly<{
  accessToken: string;
  environment: JumiaEnvironment;
  signal: AbortSignal;
  tokenExpiresAt: Date;
}>): Promise<JumiaShop[] | null> {
  if (
    (environment !== 'staging' && environment !== 'production') ||
    typeof accessToken !== 'string' ||
    accessToken.length > 8192 ||
    !/^[A-Za-z0-9._~+/-]+=*$/u.test(accessToken)
  )
    return null;

  let lastNow = performance.now();
  const expiry = tokenExpiresAt.getTime();
  const deadline = lastNow + Math.min(MAX_DISCOVERY_MS, expiry - Date.now());
  const controller = new AbortController();
  const signal = AbortSignal.any([callerSignal, controller.signal]);
  const remaining = () => {
    const now = performance.now();
    if (!Number.isFinite(now) || now < lastNow || signal.aborted) return 0;
    lastNow = now;
    const delay = Math.min(deadline - now, expiry - Date.now());
    return Number.isFinite(delay) && delay > 0 ? delay : 0;
  };
  const budget = remaining();
  if (!budget) return null;

  // Covers the provider request even if a sender is slow to observe abort.
  let stop: () => void = () => undefined;
  const interrupted = new Promise<null>((resolve) => {
    stop = () => resolve(null);
    signal.addEventListener('abort', stop, { once: true });
  });
  const timer = setTimeout(() => controller.abort(), Math.ceil(budget));
  const url = `${getJumiaBaseUrl(environment)}/shops`;
  try {
    const permit = await reserveJumiaRequestSlot({ deadline, signal });
    const request: RequestInit = {
      method: 'GET',
      redirect: 'error',
      cache: 'no-store',
      signal,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    };
    // No intervening await after consuming the one permit, and never retry.
    if (!permit || !remaining() || !permit.consume() || !remaining())
      return null;
    const attempt = sendJumiaSingleHttpsAttempt(url, request).then(
      (response) => {
        if (remaining()) return response;
        discardJumiaPreflightBody(response.body);
        return null;
      }
    );
    const response = await Promise.race([attempt, interrupted]);
    if (
      !response ||
      !remaining() ||
      response.status !== 200 ||
      response.redirected ||
      response.url !== url
    ) {
      discardJumiaPreflightBody(response?.body);
      return null;
    }
    const result = await readBoundedJumiaPreflightJson(
      response,
      signal,
      remaining
    );
    if (result.kind !== 'json' || !remaining()) return null;

    const parsed = JumiaShopsResponseSchema.safeParse(result.body);
    if (!parsed.success) return null;
    const { shops } = parsed.data;
    const ids = new Set(shops.map((shop) => shop.id));
    if (ids.has('oauth') || ids.size !== shops.length || !remaining())
      return null;
    return shops;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}
