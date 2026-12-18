import { afterEach, describe, expect, it } from 'vitest';
import {
  clearSupabaseJwksCacheForTests,
  verifySupabaseAccessTokenWithJwks,
} from './supabase-jwks';

function toBase64Url(input: Uint8Array | string): string {
  const bytes =
    typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function signEs256Jwt(
  privateKey: CryptoKey,
  header: Record<string, unknown>,
  payload: Record<string, unknown>
): Promise<string> {
  const headerSeg = toBase64Url(JSON.stringify(header));
  const payloadSeg = toBase64Url(JSON.stringify(payload));
  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(`${headerSeg}.${payloadSeg}`)
  );
  return `${headerSeg}.${payloadSeg}.${toBase64Url(new Uint8Array(sigBuf))}`;
}

describe('verifySupabaseAccessTokenWithJwks', () => {
  const validUserId = '11111111-1111-4111-8111-111111111111';

  afterEach(() => {
    clearSupabaseJwksCacheForTests();
  });

  it('verifies an ES256 Supabase JWT locally using cached JWKS without calling auth/v1/user', async () => {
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
    const token = await signEs256Jwt(
      keyPair.privateKey,
      { alg: 'ES256', kid: 'kid-1', typ: 'JWT' },
      {
        sub: validUserId,
        email: 'player@example.com',
        role: 'authenticated',
        aud: 'authenticated',
        iss: 'https://proj.supabase.co/auth/v1',
        is_anonymous: false,
        nbf: Math.floor((nowMs - 1_000) / 1000),
        exp: Math.floor((nowMs + 60_000) / 1000),
      }
    );

    const first = await verifySupabaseAccessTokenWithJwks(`Bearer ${token}`, {
      supabaseUrl: 'https://proj.supabase.co',
      nowMs,
      fetchImpl: fetchMock,
    });
    const second = await verifySupabaseAccessTokenWithJwks(`Bearer ${token}`, {
      supabaseUrl: 'https://proj.supabase.co',
      nowMs: nowMs + 10_000,
      fetchImpl: fetchMock,
    });

    expect(first.userId).toBe(validUserId);
    expect(second.userId).toBe(validUserId);
    expect(jwksCalls).toBe(1);
  });

  it('rejects wrong issuer, audience, role, anonymous users, non-UUID sub, future nbf, and malformed signatures with 401', async () => {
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
    const fetchMock: typeof fetch = async () =>
      new Response(jwksBody, { status: 200 });

    const nowMs = 1_760_000_000_000;
    const baseClaims = {
      sub: validUserId,
      role: 'authenticated',
      aud: 'authenticated',
      iss: 'https://proj.supabase.co/auth/v1',
      exp: Math.floor((nowMs + 60_000) / 1000),
    };

    const badCases = [
      { ...baseClaims, iss: 'https://other.supabase.co/auth/v1' },
      { ...baseClaims, aud: 'other-aud' },
      { ...baseClaims, role: 'service_role' },
      { ...baseClaims, is_anonymous: true },
      { ...baseClaims, sub: 'not-a-uuid' },
      { ...baseClaims, nbf: Math.floor((nowMs + 30_000) / 1000) },
    ];

    for (const claims of badCases) {
      const token = await signEs256Jwt(
        keyPair.privateKey,
        { alg: 'ES256', kid: 'kid-1', typ: 'JWT' },
        claims
      );
      await expect(
        verifySupabaseAccessTokenWithJwks(`Bearer ${token}`, {
          supabaseUrl: 'https://proj.supabase.co',
          nowMs,
          fetchImpl: fetchMock,
        })
      ).rejects.toMatchObject({ status: 401 });
    }

    const headerSeg = toBase64Url(
      JSON.stringify({ alg: 'ES256', kid: 'kid-1' })
    );
    const payloadSeg = toBase64Url(JSON.stringify(baseClaims));
    await expect(
      verifySupabaseAccessTokenWithJwks(
        `Bearer ${headerSeg}.${payloadSeg}.***not-valid-base64***`,
        {
          supabaseUrl: 'https://proj.supabase.co',
          nowMs,
          fetchImpl: fetchMock,
        }
      )
    ).rejects.toMatchObject({ code: 'QUIZ_JWT_INVALID', status: 401 });
  });
});
