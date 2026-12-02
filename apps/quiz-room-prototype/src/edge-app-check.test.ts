import { afterEach, describe, expect, it, vi } from 'vitest';
import { base64UrlEncode, base64UrlEncodeJson } from './crypto';
import {
  clearAppCheckJwksCacheForTests,
  verifyEdgeFirebaseAppCheckToken,
  verifyFreshSupabaseSession,
} from './edge-app-check';

const PROJECT_NUMBER = '123456789012';
const ALLOWED_APP_ID = '1:123456789012:ios:abcdef123456';
const NOW_MS = Date.parse('2026-12-01T10:00:00.000Z');
const NOW_SEC = Math.floor(NOW_MS / 1000);

async function createRsaSigner(kid: string) {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;
  const publicJwk = (await crypto.subtle.exportKey(
    'jwk',
    pair.publicKey
  )) as JsonWebKey;

  const signToken = async (
    payload: Record<string, unknown>,
    headerOverrides: Record<string, unknown> = {}
  ) => {
    const header = base64UrlEncodeJson({
      alg: 'RS256',
      typ: 'JWT',
      kid,
      ...headerOverrides,
    });
    const body = base64UrlEncodeJson(payload);
    const sigBuf = await crypto.subtle.sign(
      { name: 'RSASSA-PKCS1-v1_5' },
      pair.privateKey,
      new TextEncoder().encode(`${header}.${body}`)
    );
    return `${header}.${body}.${base64UrlEncode(new Uint8Array(sigBuf))}`;
  };

  return {
    jwk: { ...publicJwk, kid, alg: 'RS256', use: 'sig' },
    signToken,
  };
}

describe('verifyEdgeFirebaseAppCheckToken', () => {
  afterEach(() => {
    clearAppCheckJwksCacheForTests();
    vi.restoreAllMocks();
  });

  it('verifies a valid RS256 App Check token, caches JWKS, and refreshes on unknown kid', async () => {
    const key1 = await createRsaSigner('kid-1');
    const key2 = await createRsaSigner('kid-2');
    let jwksCalls = 0;
    const fetchImpl = (async () => {
      jwksCalls += 1;
      return new Response(
        JSON.stringify({
          keys: jwksCalls === 1 ? [key1.jwk] : [key1.jwk, key2.jwk],
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const validPayload = {
      iss: `https://firebaseappcheck.googleapis.com/${PROJECT_NUMBER}`,
      aud: [`projects/${PROJECT_NUMBER}`],
      sub: ALLOWED_APP_ID,
      iat: NOW_SEC - 10,
      exp: NOW_SEC + 300,
    };
    const token1 = await key1.signToken(validPayload);
    const result1 = await verifyEdgeFirebaseAppCheckToken(
      token1,
      { projectNumber: PROJECT_NUMBER, allowedAppIds: [ALLOWED_APP_ID] },
      { nowMs: NOW_MS, fetchImpl }
    );
    expect(result1.issuedAtMs).toBe((NOW_SEC - 10) * 1000);
    expect(jwksCalls).toBe(1);

    // Second call with kid-1 hits cache
    await verifyEdgeFirebaseAppCheckToken(
      token1,
      { projectNumber: PROJECT_NUMBER, allowedAppIds: [ALLOWED_APP_ID] },
      { nowMs: NOW_MS + 1_000, fetchImpl }
    );
    expect(jwksCalls).toBe(1);

    // Unknown kid-2 triggers forced JWKS refresh and succeeds
    const token2 = await key2.signToken(validPayload);
    const result2 = await verifyEdgeFirebaseAppCheckToken(
      token2,
      { projectNumber: PROJECT_NUMBER, allowedAppIds: [ALLOWED_APP_ID] },
      { nowMs: NOW_MS + 2_000, fetchImpl }
    );
    expect(result2.issuedAtMs).toBe((NOW_SEC - 10) * 1000);
    expect(jwksCalls).toBe(2);
  });

  it('rejects malformed, bad-signature, wrong-claims, expired, future-nbf, and missing-iat tokens', async () => {
    const key1 = await createRsaSigner('kid-1');
    const wrongKey = await createRsaSigner('kid-1');
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ keys: [key1.jwk] }), {
        status: 200,
      })) as unknown as typeof fetch;
    const cfg = {
      projectNumber: PROJECT_NUMBER,
      allowedAppIds: [ALLOWED_APP_ID],
    };
    const base = {
      iss: `https://firebaseappcheck.googleapis.com/${PROJECT_NUMBER}`,
      aud: `projects/${PROJECT_NUMBER}`,
      sub: ALLOWED_APP_ID,
      iat: NOW_SEC - 10,
      exp: NOW_SEC + 300,
    };

    // Malformed
    await expect(
      verifyEdgeFirebaseAppCheckToken('not-a-jwt', cfg, {
        nowMs: NOW_MS,
        fetchImpl,
      })
    ).rejects.toMatchObject({ status: 403 });

    // Noncanonical base64url padding on an otherwise valid token
    const validTok = await key1.signToken(base);
    await expect(
      verifyEdgeFirebaseAppCheckToken(`${validTok}=`, cfg, {
        nowMs: NOW_MS,
        fetchImpl,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_APP_ATTESTATION_REQUIRED',
      status: 403,
    });

    // Bad signature (signed by different RSA key with same kid)
    await expect(
      verifyEdgeFirebaseAppCheckToken(await wrongKey.signToken(base), cfg, {
        nowMs: NOW_MS,
        fetchImpl,
      })
    ).rejects.toMatchObject({ status: 403 });

    // Wrong issuer, wrong audience, disallowed sub, expired, future nbf, missing iat
    const badPayloads: Record<string, unknown>[] = [
      { ...base, iss: 'https://evil.example' },
      { ...base, aud: 'projects/999999' },
      { ...base, sub: '1:123:ios:other-app' },
      { ...base, exp: NOW_SEC - 60 },
      { ...base, nbf: NOW_SEC + 120 },
      { iss: base.iss, aud: base.aud, sub: base.sub, exp: base.exp },
    ];
    for (const bad of badPayloads) {
      await expect(
        verifyEdgeFirebaseAppCheckToken(await key1.signToken(bad), cfg, {
          nowMs: NOW_MS,
          fetchImpl,
        })
      ).rejects.toMatchObject({
        code: 'QUIZ_APP_ATTESTATION_REQUIRED',
        status: 403,
      });
    }
  });
});

describe('verifyFreshSupabaseSession', () => {
  it('accepts matching 200 user, rejects 401/mismatch, and fails closed 503 on outage/unconfigured', async () => {
    await expect(
      verifyFreshSupabaseSession('Bearer tok', {
        supabaseUrl: 'https://proj.supabase.co',
        supabaseAnonKey: 'anon',
        expectedUserId: 'user-1',
        fetchImpl: (async () =>
          new Response(JSON.stringify({ id: 'user-1' }), {
            status: 200,
          })) as unknown as typeof fetch,
      })
    ).resolves.toEqual({ userId: 'user-1', email: null });

    await expect(
      verifyFreshSupabaseSession('Bearer tok', {
        supabaseUrl: 'https://proj.supabase.co',
        supabaseAnonKey: 'anon',
        expectedUserId: 'user-1',
        fetchImpl: (async () =>
          new Response('{}', { status: 401 })) as unknown as typeof fetch,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_SESSION_REVOKED', status: 401 });

    await expect(
      verifyFreshSupabaseSession('Bearer tok', {
        supabaseUrl: 'https://proj.supabase.co',
        supabaseAnonKey: 'anon',
        expectedUserId: 'user-1',
        fetchImpl: (async () =>
          new Response(JSON.stringify({ id: 'other-user' }), {
            status: 200,
          })) as unknown as typeof fetch,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_SESSION_REVOKED', status: 401 });

    await expect(
      verifyFreshSupabaseSession('Bearer tok', {
        supabaseUrl: 'https://proj.supabase.co',
        supabaseAnonKey: 'anon',
        expectedUserId: 'user-1',
        fetchImpl: (async () =>
          new Response('{}', { status: 500 })) as unknown as typeof fetch,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_AUTH_UNAVAILABLE', status: 503 });

    await expect(
      verifyFreshSupabaseSession('Bearer tok', {
        supabaseUrl: 'https://proj.supabase.co',
        expectedUserId: 'user-1',
      })
    ).rejects.toMatchObject({ code: 'QUIZ_AUTH_UNAVAILABLE', status: 503 });
  });
});
