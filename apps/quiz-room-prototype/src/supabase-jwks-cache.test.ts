import { afterEach, describe, expect, it } from 'vitest';
import {
  clearSupabaseJwksCacheForTests,
  isKnownUnknownKid,
  loadSupabaseJwks,
  rememberUnknownKid,
} from './supabase-jwks-cache';

describe('supabase-jwks-cache', () => {
  afterEach(() => {
    clearSupabaseJwksCacheForTests();
  });

  it('coalesces concurrent JWKS fetches and enforces cooldown + negative caching on unknown kids', async () => {
    const keyPair = (await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    )) as CryptoKeyPair;
    const publicJwk = (await crypto.subtle.exportKey(
      'jwk',
      keyPair.publicKey
    )) as JsonWebKey;
    const jwksBody = JSON.stringify({
      keys: [{ ...publicJwk, kid: 'kid-1', alg: 'ES256' }],
    });

    let jwksCalls = 0;
    const fetchMock: typeof fetch = async () => {
      jwksCalls += 1;
      return new Response(jwksBody, { status: 200 });
    };

    const nowMs = 1_760_000_000_000;
    const url = 'https://proj.supabase.co';
    const [m1, m2] = await Promise.all([
      loadSupabaseJwks(url, fetchMock, nowMs),
      loadSupabaseJwks(url, fetchMock, nowMs),
    ]);

    expect(m1.has('kid-1')).toBe(true);
    expect(m2.has('kid-1')).toBe(true);
    expect(jwksCalls).toBe(1);

    // First forced refresh immediately after normal cache fill succeeds (key rotation)
    await loadSupabaseJwks(url, fetchMock, nowMs + 1_000, true);
    expect(jwksCalls).toBe(2);

    // Subsequent forced refresh within 30s cooldown reuses cached map without re-fetching
    await loadSupabaseJwks(url, fetchMock, nowMs + 2_000, true);
    expect(jwksCalls).toBe(2);

    rememberUnknownKid(url, 'bad-kid', nowMs);
    expect(isKnownUnknownKid(url, 'bad-kid', nowMs + 1_000)).toBe(true);
    expect(isKnownUnknownKid(url, 'bad-kid', nowMs + 120_000)).toBe(false);
  });

  it('maps JWKS HTTP failures to 503 QuizRoomError', async () => {
    await expect(
      loadSupabaseJwks(
        'https://proj.supabase.co',
        async () => new Response('down', { status: 500 }),
        1_760_000_000_000
      )
    ).rejects.toMatchObject({ code: 'QUIZ_JWKS_UNAVAILABLE', status: 503 });
  });
});
