import { describe, expect, it } from 'vitest';
import {
  extractOriginForwardedCredentials,
  isQueryDependentOriginOverride,
  isSupabaseAuthCookieName,
  shouldOverrideUserWorkerToOrigin,
} from './request-overrides';

describe('request-overrides (frozen inventory request & query parity)', () => {
  it('recognizes Supabase auth session cookies while ignoring PKCE code-verifier and unrelated cookies', () => {
    expect(isSupabaseAuthCookieName('supabase-auth-token')).toBe(true);
    expect(isSupabaseAuthCookieName('sb-projectref-auth-token.0')).toBe(true);
    expect(
      isSupabaseAuthCookieName('sb-projectref-auth-token-code-verifier')
    ).toBe(false);
    expect(isSupabaseAuthCookieName('_ga')).toBe(false);

    const creds = extractOriginForwardedCredentials(
      new Headers({
        cookie:
          '_ga=1; sb-proj-auth-token=jwt123; __prerender_bypass=draft1; sb-proj-auth-token-code-verifier=pkce',
      })
    );
    expect(creds.hasDraftCookie).toBe(true);
    expect(creds.hasAuthSession).toBe(true);
    expect(creds.cookieHeader).toBe(
      'sb-proj-auth-token=jwt123; __prerender_bypass=draft1'
    );

    const merchantId = '11111111-1111-4111-8111-111111111111';
    const cartAndCsrfCreds = extractOriginForwardedCredentials(
      new Headers({
        cookie: `__Host-csrf-token=csrf1; baci-cart-${merchantId}=cp1.pay.sig; baci-cart-hint-${merchantId}=1; baci-cart-99999999-9999-4999-8999-999999999999=other`,
        authorization: 'Bearer cp1.devicePayload.deviceSignature',
      }),
      merchantId
    );
    expect(cartAndCsrfCreds.hasAuthSession).toBe(false);
    expect(cartAndCsrfCreds.hasDraftCookie).toBe(false);
    expect(cartAndCsrfCreds.hasOriginApiCredential).toBe(true);
    expect(cartAndCsrfCreds.authorizationHeader).toBe(
      'Bearer cp1.devicePayload.deviceSignature'
    );
    expect(cartAndCsrfCreds.cookieHeader).toBe(
      `__Host-csrf-token=csrf1; baci-cart-${merchantId}=cp1.pay.sig; baci-cart-hint-${merchantId}=1`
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

  it('overrides User Worker for router-data, auth hints, Accept: text/markdown, and localized /blog/:postSlug', () => {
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

    const validJwt = 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl';
    const authHeaderCreds = extractOriginForwardedCredentials(
      new Headers({ authorization: validJwt })
    );
    expect(authHeaderCreds.authorizationHeader).toBe(validJwt);
    expect(
      shouldOverrideUserWorkerToOrigin({
        method: 'GET',
        normPath: '/',
        segments: [],
        headers: new Headers({ authorization: validJwt }),
        isPreview: false,
        credentials: authHeaderCreds,
      })
    ).toBe(true);

    // Forged non-JWT or non-Bearer Authorization headers are dropped and do not trigger origin auth session override
    const forgedCreds = extractOriginForwardedCredentials(
      new Headers({
        authorization: 'Bearer forged-opaque-string',
        'x-supabase-auth-token': 'not-a-jwt',
      })
    );
    expect(forgedCreds.authorizationHeader).toBeNull();
    expect(forgedCreds.supabaseAuthTokenHeader).toBeNull();
    expect(forgedCreds.hasAuthSession).toBe(false);
    expect(
      shouldOverrideUserWorkerToOrigin({
        method: 'GET',
        normPath: '/',
        segments: [],
        headers: new Headers({ authorization: 'Basic dXNlcjpwYXNz' }),
        isPreview: false,
        credentials: forgedCreds,
      })
    ).toBe(false);

    // Never overrides internal /_baci/catalog or preview hosts
    expect(
      shouldOverrideUserWorkerToOrigin({
        method: 'GET',
        normPath: '/_baci/catalog',
        segments: ['_baci', 'catalog'],
        headers: new Headers({ rsc: '1', 'accept-language': 'en-US' }),
        isPreview: false,
        credentials: authHeaderCreds,
      })
    ).toBe(false);
  });

  it('detects query-dependent listing filters and PDP/compare query parameters', () => {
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
