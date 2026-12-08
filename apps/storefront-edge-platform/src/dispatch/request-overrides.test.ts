import { describe, expect, it } from 'vitest';
import { CANONICAL_DRAFT_PROOF_MATERIAL } from './edge-override-constants';
import {
  EDGE_AUTH_COOKIE_NAME,
  EDGE_DRAFT_COOKIE_NAME,
  signEdgeOverrideProofToken,
} from './edge-override-tokens';
import {
  extractOriginForwardedCredentials,
  isQueryDependentOriginOverride,
  isSupabaseAuthCookieName,
  shouldOverrideUserWorkerToOrigin,
  verifyOriginForwardedCredentials,
} from './request-overrides';

const SHARED_SECRET = 's'.repeat(32);
const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';

function buildSyntacticJwt(expOffsetSec = 3600): string {
  const b64u = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + expOffsetSec;
  return `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u({ sub: 'user-1', exp })}.c2lnbmF0dXJlMTIz`;
}

describe('request-overrides (frozen inventory request & query parity)', () => {
  it('refuses unverified draft cookies and unverified bearer/auth shapes from setting edge-override flags', async () => {
    expect(isSupabaseAuthCookieName('supabase-auth-token')).toBe(true);
    expect(isSupabaseAuthCookieName('sb-projectref-auth-token.0')).toBe(true);
    expect(
      isSupabaseAuthCookieName('sb-projectref-auth-token-code-verifier')
    ).toBe(false);
    expect(isSupabaseAuthCookieName('_ga')).toBe(false);

    const unverifiedCreds = await verifyOriginForwardedCredentials(
      new Headers({
        cookie:
          '_ga=1; sb-proj-auth-token=jwt123; __prerender_bypass=draft1; sb-proj-auth-token-code-verifier=pkce',
        authorization: 'Bearer aa.aa.aa',
        'x-supabase-auth-token': 'bb.bb.bb',
      }),
      MERCHANT_ID,
      SHARED_SECRET
    );
    expect(unverifiedCreds.hasDraftCookie).toBe(false);
    expect(unverifiedCreds.hasAuthSession).toBe(false);
    expect(unverifiedCreds.authorizationHeader).toBeNull();
    expect(unverifiedCreds.supabaseAuthTokenHeader).toBeNull();
    // Unverified __prerender_bypass is never forwarded upstream; allowlisted auth cookie stays available for Row 6 API proxy routes
    expect(unverifiedCreds.cookieHeader).toBe('sb-proj-auth-token=jwt123');
    expect(unverifiedCreds.hasOriginApiCredential).toBe(true);
    expect(
      shouldOverrideUserWorkerToOrigin({
        method: 'GET',
        normPath: '/',
        segments: [],
        headers: new Headers(),
        isPreview: false,
        credentials: unverifiedCreds,
      })
    ).toBe(false);
    expect(
      shouldOverrideUserWorkerToOrigin({
        method: 'GET',
        normPath: '/blog/draft-post',
        segments: ['blog', 'draft-post'],
        headers: new Headers(),
        isPreview: false,
        credentials: unverifiedCreds,
      })
    ).toBe(false);

    const cartAndCsrfCreds = extractOriginForwardedCredentials(
      new Headers({
        cookie: `__Host-csrf-token=csrf1; baci-cart-${MERCHANT_ID}=cp1.pay.sig; baci-cart-hint-${MERCHANT_ID}=1; baci-cart-99999999-9999-4999-8999-999999999999=other`,
        authorization: 'Bearer cp1.devicePayload.deviceSignature',
      }),
      MERCHANT_ID
    );
    expect(cartAndCsrfCreds.hasAuthSession).toBe(false);
    expect(cartAndCsrfCreds.hasDraftCookie).toBe(false);
    expect(cartAndCsrfCreds.hasOriginApiCredential).toBe(true);
    expect(cartAndCsrfCreds.authorizationHeader).toBe(
      'Bearer cp1.devicePayload.deviceSignature'
    );
    expect(cartAndCsrfCreds.cookieHeader).toBe(
      `__Host-csrf-token=csrf1; baci-cart-${MERCHANT_ID}=cp1.pay.sig; baci-cart-hint-${MERCHANT_ID}=1`
    );
    expect(
      shouldOverrideUserWorkerToOrigin({
        method: 'GET',
        normPath: '/',
        segments: [],
        headers: new Headers(),
        isPreview: false,
        credentials: cartAndCsrfCreds,
      })
    ).toBe(false);
  });

  it('verifies HMAC-attested edge draft and auth tokens while rejecting expired, alg:none, or cross-merchant proofs', async () => {
    const expSec = Math.floor(Date.now() / 1000) + 600;
    const draftProof = await signEdgeOverrideProofToken({
      kind: 'draft',
      merchantId: MERCHANT_ID,
      credentialMaterial: CANONICAL_DRAFT_PROOF_MATERIAL,
      sharedSecret: SHARED_SECRET,
      expEpochSec: expSec,
    });
    const verifiedDraft = await verifyOriginForwardedCredentials(
      new Headers({
        cookie: `__prerender_bypass=real-draft-secret; ${EDGE_DRAFT_COOKIE_NAME}=${draftProof}`,
      }),
      MERCHANT_ID,
      SHARED_SECRET
    );
    expect(verifiedDraft.hasDraftCookie).toBe(true);
    expect(verifiedDraft.cookieHeader).toBe(
      '__prerender_bypass=real-draft-secret'
    );
    expect(
      shouldOverrideUserWorkerToOrigin({
        method: 'GET',
        normPath: '/blog/unpublished-launch',
        segments: ['blog', 'unpublished-launch'],
        headers: new Headers(),
        isPreview: false,
        credentials: verifiedDraft,
      })
    ).toBe(true);
    // Verified draft cookie only overrides /blog* routes, never Row 8 homepage
    expect(
      shouldOverrideUserWorkerToOrigin({
        method: 'GET',
        normPath: '/',
        segments: [],
        headers: new Headers(),
        isPreview: false,
        credentials: verifiedDraft,
      })
    ).toBe(false);

    // Cross-merchant replay or missing __prerender_bypass fails closed
    const wrongMerchantDraft = await verifyOriginForwardedCredentials(
      new Headers({
        cookie: `__prerender_bypass=real-draft-secret; ${EDGE_DRAFT_COOKIE_NAME}=${draftProof}`,
      }),
      '22222222-2222-4222-8222-222222222222',
      SHARED_SECRET
    );
    expect(wrongMerchantDraft.hasDraftCookie).toBe(false);
    expect(wrongMerchantDraft.cookieHeader).toBeNull();

    const missingBypassDraft = await verifyOriginForwardedCredentials(
      new Headers({
        cookie: `${EDGE_DRAFT_COOKIE_NAME}=${draftProof}`,
      }),
      MERCHANT_ID,
      SHARED_SECRET
    );
    expect(missingBypassDraft.hasDraftCookie).toBe(false);
    expect(missingBypassDraft.cookieHeader).toBeNull();

    const validJwt = `Bearer ${buildSyntacticJwt(3600)}`;
    const unattestedJwtCreds = await verifyOriginForwardedCredentials(
      new Headers({ authorization: validJwt }),
      MERCHANT_ID,
      SHARED_SECRET
    );
    // Signature-unverified non-cp1 Bearer JWTs are dropped at Dispatch unless attested by baci-edge-auth
    expect(unattestedJwtCreds.authorizationHeader).toBeNull();
    expect(unattestedJwtCreds.hasAuthSession).toBe(false);
    expect(
      shouldOverrideUserWorkerToOrigin({
        method: 'GET',
        normPath: '/',
        segments: [],
        headers: new Headers({ authorization: validJwt }),
        isPreview: false,
        credentials: unattestedJwtCreds,
      })
    ).toBe(false);

    const authProof = await signEdgeOverrideProofToken({
      kind: 'auth',
      merchantId: MERCHANT_ID,
      credentialMaterial: validJwt,
      sharedSecret: SHARED_SECRET,
      expEpochSec: expSec,
    });
    const verifiedAuthCreds = await verifyOriginForwardedCredentials(
      new Headers({
        authorization: validJwt,
        cookie: `${EDGE_AUTH_COOKIE_NAME}=${authProof}`,
      }),
      MERCHANT_ID,
      SHARED_SECRET
    );
    expect(verifiedAuthCreds.hasAuthSession).toBe(true);
    const substitutedJwt = `Bearer ${buildSyntacticJwt(1800)}`;
    const substitutedAuthCreds = await verifyOriginForwardedCredentials(
      new Headers({
        authorization: substitutedJwt,
        cookie: `${EDGE_AUTH_COOKIE_NAME}=${authProof}`,
      }),
      MERCHANT_ID,
      SHARED_SECRET
    );
    expect(substitutedAuthCreds.hasAuthSession).toBe(false);
    expect(
      shouldOverrideUserWorkerToOrigin({
        method: 'GET',
        normPath: '/',
        segments: [],
        headers: new Headers({ authorization: validJwt }),
        isPreview: false,
        credentials: verifiedAuthCreds,
      })
    ).toBe(true);

    // Expired JWTs are rejected even for API header forwarding
    const expiredJwtCreds = extractOriginForwardedCredentials(
      new Headers({ authorization: `Bearer ${buildSyntacticJwt(-120)}` })
    );
    expect(expiredJwtCreds.authorizationHeader).toBeNull();
  });

  it('overrides User Worker for router-data, Accept: text/markdown, and localized /blog/:postSlug, and detects query filters', () => {
    const emptyCreds = extractOriginForwardedCredentials(new Headers());
    expect(
      shouldOverrideUserWorkerToOrigin({
        method: 'GET',
        normPath: '/products/phone',
        segments: ['products', 'phone'],
        headers: new Headers({ rsc: '1' }),
        isPreview: false,
        credentials: emptyCreds,
      })
    ).toBe(true);
    expect(
      shouldOverrideUserWorkerToOrigin({
        method: 'GET',
        normPath: '/products/phone',
        segments: ['products', 'phone'],
        headers: new Headers({ accept: 'text/markdown, text/html;q=0.8' }),
        isPreview: false,
        credentials: emptyCreds,
      })
    ).toBe(true);
    expect(
      shouldOverrideUserWorkerToOrigin({
        method: 'GET',
        normPath: '/blog/launch-notes',
        segments: ['blog', 'launch-notes'],
        headers: new Headers({ 'accept-language': 'fr-FR,fr;q=0.9' }),
        isPreview: false,
        credentials: emptyCreds,
      })
    ).toBe(true);
    expect(
      shouldOverrideUserWorkerToOrigin({
        method: 'GET',
        normPath: '/_baci/catalog',
        segments: ['_baci', 'catalog'],
        headers: new Headers({ rsc: '1', 'accept-language': 'en-US' }),
        isPreview: false,
        credentials: emptyCreds,
      })
    ).toBe(false);

    expect(
      isQueryDependentOriginOverride(
        '/products',
        ['products'],
        new URLSearchParams('minPrice=100&maxPrice=200')
      )
    ).toBe(true);
    expect(
      isQueryDependentOriginOverride(
        '/products',
        ['products'],
        new URLSearchParams('utm_source=ig')
      )
    ).toBe(false);
    expect(
      isQueryDependentOriginOverride(
        '/products/iphone-17',
        ['products', 'iphone-17'],
        new URLSearchParams('variantId=v1')
      )
    ).toBe(true);
    expect(
      isQueryDependentOriginOverride(
        '/products/iphone-17',
        ['products', 'iphone-17'],
        new URLSearchParams('__baci_metadata_cache_bucket=1')
      )
    ).toBe(false);
    expect(
      isQueryDependentOriginOverride(
        '/blog/launch',
        ['blog', 'launch'],
        new URLSearchParams('thumbnail_id=1819')
      )
    ).toBe(true);
    expect(
      isQueryDependentOriginOverride(
        '/blog/launch',
        ['blog', 'launch'],
        new URLSearchParams('_thumbnail_id=1819')
      )
    ).toBe(true);
  });
});
