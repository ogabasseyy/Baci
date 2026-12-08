// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyOriginForwardedCredentials } from '../../../storefront-edge-platform/src/dispatch/request-overrides';
import {
  appendClearEdgeAuthOverrideProofCookie,
  appendEdgeAuthOverrideProofCookie,
  EDGE_AUTH_COOKIE_NAME,
  EDGE_DRAFT_COOKIE_NAME,
  setEdgeDraftOverrideProofOnCookieStore,
} from './edge-override-proof';

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const SHARED_SECRET = 's'.repeat(32);

describe('edge-override-proof origin minter <-> dispatch verifier compatibility', () => {
  const originalSecret = process.env.STOREFRONT_EDGE_PROXY_SECRET;

  beforeEach(() => {
    process.env.STOREFRONT_EDGE_PROXY_SECRET = SHARED_SECRET;
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.STOREFRONT_EDGE_PROXY_SECRET;
    } else {
      process.env.STOREFRONT_EDGE_PROXY_SECRET = originalSecret;
    }
    vi.restoreAllMocks();
  });

  it('mints baci-edge-draft cookies in apps/web that verify in baci-storefront-dispatch and forward __prerender_bypass', async () => {
    const cookieJar = new Map<string, string>([
      ['__prerender_bypass', 'next-draft-secret-value'],
    ]);
    setEdgeDraftOverrideProofOnCookieStore(
      {
        get: (name) => {
          const val = cookieJar.get(name);
          return val !== undefined ? { value: val } : undefined;
        },
        set: (name, value) => {
          cookieJar.set(name, value);
        },
      },
      MERCHANT_ID
    );
    const mintedDraftToken = cookieJar.get(EDGE_DRAFT_COOKIE_NAME);
    expect(mintedDraftToken).toMatch(/^\d{10,12}\.[A-Za-z0-9_-]{43}$/);

    const verified = await verifyOriginForwardedCredentials(
      new Headers({
        cookie: `__prerender_bypass=next-draft-secret-value; ${EDGE_DRAFT_COOKIE_NAME}=${mintedDraftToken}`,
      }),
      MERCHANT_ID,
      SHARED_SECRET
    );
    expect(verified.hasDraftCookie).toBe(true);
    expect(verified.cookieHeader).toBe(
      '__prerender_bypass=next-draft-secret-value'
    );
  });

  it('mints baci-edge-auth Set-Cookie headers on verified customer responses that verify in baci-storefront-dispatch and clears on logout', async () => {
    const reqHeaders = new Headers({
      cookie: 'sb-proj-auth-token=verified-session-cookie; _ga=ignore',
    });
    const res = new Response('{"authenticated":true}', { status: 200 });
    appendEdgeAuthOverrideProofCookie(res, reqHeaders, MERCHANT_ID);

    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain(`${EDGE_AUTH_COOKIE_NAME}=`);
    expect(setCookie).toContain('HttpOnly');
    const authTokenPair = setCookie.split(';')[0] ?? '';

    const verified = await verifyOriginForwardedCredentials(
      new Headers({
        cookie: `sb-proj-auth-token=verified-session-cookie; ${authTokenPair}`,
      }),
      MERCHANT_ID,
      SHARED_SECRET
    );
    expect(verified.hasAuthSession).toBe(true);
    expect(verified.cookieHeader).toBe(
      'sb-proj-auth-token=verified-session-cookie'
    );

    const clearRes = new Response('{"authenticated":false}', { status: 200 });
    appendClearEdgeAuthOverrideProofCookie(clearRes);
    expect(clearRes.headers.get('set-cookie')).toContain(
      `${EDGE_AUTH_COOKIE_NAME}=; Path=/; Max-Age=0`
    );
  });
});
