import { afterEach, describe, expect, it } from 'vitest';
import {
  EDGE_ATTESTATION_TTL_MS,
  issueEdgeAttestationChallenge,
  verifyEdgeAttestationChallenge,
} from '../src/edge-attestation';
import {
  parseEventsSnapshotPayload,
  projectEventsSnapshotAtTime,
} from '../src/events-edge-cache';
import {
  clearSupabaseJwksCacheForTests,
  verifySupabaseAccessTokenWithJwks,
} from '../src/supabase-jwks';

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

describe('events-edge-cache', () => {
  it('promotes scheduled events to active at startsAt and drops expired events', () => {
    const snapshot = parseEventsSnapshotPayload(
      {
        merchantId: 'merchant-1',
        merchantSlug: 'Ogabassey',
        events: [
          {
            id: 'evt-1',
            status: 'scheduled',
            startsAt: '2026-12-01T09:00:00.000Z',
            endsAt: '2026-12-01T09:15:00.000Z',
          },
          {
            id: 'evt-old',
            status: 'active',
            startsAt: '2026-12-01T08:00:00.000Z',
            endsAt: '2026-12-01T08:15:00.000Z',
          },
        ],
      },
      Date.parse('2026-12-01T08:55:00.000Z')
    );

    expect(snapshot.merchantSlug).toBe('ogabassey');

    const beforeStart = projectEventsSnapshotAtTime(
      snapshot,
      Date.parse('2026-12-01T08:59:59.000Z')
    );
    expect(beforeStart.events).toHaveLength(1);
    expect(beforeStart.events[0]?.status).toBe('scheduled');

    const atStart = projectEventsSnapshotAtTime(
      snapshot,
      Date.parse('2026-12-01T09:00:00.000Z')
    );
    expect(atStart.events).toHaveLength(1);
    expect(atStart.events[0]?.status).toBe('active');
    expect(atStart.serverNow).toBe('2026-12-01T09:00:00.000Z');
  });
});

describe('edge-attestation', () => {
  const secret = 'test-attestation-secret-32-chars-min!';

  it('issues and verifies a stateless HMAC challenge within its 2-minute TTL', async () => {
    const nowMs = 1_760_000_000_000;
    const challenge = await issueEdgeAttestationChallenge({
      userId: 'user-1',
      eventId: 'evt-1',
      secret,
      nowMs,
    });

    await expect(
      verifyEdgeAttestationChallenge(challenge.nonce, {
        secret,
        expectedUserId: 'user-1',
        expectedEventId: 'evt-1',
        nowMs: nowMs + 60_000,
      })
    ).resolves.toBeUndefined();

    await expect(
      verifyEdgeAttestationChallenge(challenge.nonce, {
        secret,
        expectedUserId: 'user-1',
        expectedEventId: 'evt-1',
        nowMs: nowMs + EDGE_ATTESTATION_TTL_MS + 1,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_ATTESTATION_EXPIRED', status: 401 });

    await expect(
      verifyEdgeAttestationChallenge(challenge.nonce, {
        secret,
        expectedUserId: 'user-2',
        expectedEventId: 'evt-1',
        nowMs: nowMs + 1_000,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_ATTESTATION_MISMATCH', status: 403 });
  });
});

describe('verifySupabaseAccessTokenWithJwks', () => {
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
    const headerSeg = toBase64Url(
      JSON.stringify({ alg: 'ES256', kid: 'kid-1', typ: 'JWT' })
    );
    const payloadSeg = toBase64Url(
      JSON.stringify({
        sub: 'user-abc',
        email: 'player@example.com',
        role: 'authenticated',
        exp: Math.floor((nowMs + 60_000) / 1000),
      })
    );
    const sigBuf = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      keyPair.privateKey,
      new TextEncoder().encode(`${headerSeg}.${payloadSeg}`)
    );
    const token = `${headerSeg}.${payloadSeg}.${toBase64Url(new Uint8Array(sigBuf))}`;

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

    expect(first.userId).toBe('user-abc');
    expect(second.userId).toBe('user-abc');
    expect(jwksCalls).toBe(1);
  });
});
