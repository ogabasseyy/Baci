import { afterEach, describe, expect, it } from 'vitest';
import {
  EDGE_ATTESTATION_TTL_MS,
  issueEdgeAttestationChallenge,
  verifyEdgeAttestationChallenge,
} from '../src/edge-attestation';
import {
  EVENTS_SNAPSHOT_MAX_AGE_MS,
  isEventsSnapshotFresh,
  MAX_SNAPSHOT_EVENTS,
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

describe('events-edge-cache', () => {
  it('promotes scheduled events to active at startsAt, transitions to finalizing at endsAt, and drops expired events', () => {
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
            secretInternalField: 'should-be-stripped',
          },
          {
            id: 'evt-old',
            status: 'active',
            startsAt: '2026-12-01T08:00:00.000Z',
            endsAt: '2026-12-01T08:15:00.000Z',
          },
          {
            id: 'evt-completed',
            status: 'completed',
            startsAt: '2026-11-30T08:00:00.000Z',
            endsAt: '2026-11-30T08:15:00.000Z',
          },
        ],
      },
      Date.parse('2026-12-01T08:55:00.000Z')
    );

    expect(snapshot.merchantSlug).toBe('ogabassey');
    expect(
      (snapshot.events[0] as Record<string, unknown>).secretInternalField
    ).toBeUndefined();

    const beforeStart = projectEventsSnapshotAtTime(
      snapshot,
      Date.parse('2026-12-01T08:59:59.000Z')
    );
    expect(beforeStart.events).toHaveLength(2);
    expect(beforeStart.events[0]?.status).toBe('scheduled');
    expect(beforeStart.events[1]?.id).toBe('evt-completed');
    expect(beforeStart.events[1]?.status).toBe('completed');

    const atStart = projectEventsSnapshotAtTime(
      snapshot,
      Date.parse('2026-12-01T09:00:00.000Z')
    );
    expect(atStart.events).toHaveLength(2);
    expect(atStart.events[0]?.status).toBe('active');
    expect(atStart.serverNow).toBe('2026-12-01T09:00:00.000Z');

    const atEnd = projectEventsSnapshotAtTime(
      snapshot,
      Date.parse('2026-12-01T09:15:00.000Z')
    );
    expect(atEnd.events).toHaveLength(2);
    expect(atEnd.events[0]?.status).toBe('finalizing');

    const afterGrace = projectEventsSnapshotAtTime(
      snapshot,
      Date.parse('2026-12-01T09:16:01.000Z')
    );
    expect(afterGrace.events).toHaveLength(1);
    expect(afterGrace.events[0]?.id).toBe('evt-completed');
  });

  it('enforces max snapshot size, freshness window, and honors limit/offset pagination', () => {
    const tooMany = Array.from({ length: MAX_SNAPSHOT_EVENTS + 1 }, (_, i) => ({
      id: `evt-${i}`,
      status: 'scheduled',
    }));
    expect(() =>
      parseEventsSnapshotPayload({ merchantId: 'm-1', events: tooMany })
    ).toThrow(/cannot exceed/);

    const nowMs = Date.parse('2026-12-01T09:00:00.000Z');
    const snapshot = parseEventsSnapshotPayload(
      {
        merchantId: 'm-1',
        hasActiveTestEvents: true,
        events: [
          { id: 'evt-1', status: 'active' },
          { id: 'evt-2', status: 'active' },
          { id: 'evt-3', status: 'active' },
        ],
      },
      nowMs
    );
    expect(snapshot.hasActiveTestEvents).toBe(true);
    expect(isEventsSnapshotFresh(snapshot, nowMs + 60_000)).toBe(true);
    expect(
      isEventsSnapshotFresh(snapshot, nowMs + EVENTS_SNAPSHOT_MAX_AGE_MS + 1)
    ).toBe(false);

    const page1 = projectEventsSnapshotAtTime(snapshot, nowMs, {
      limit: 2,
      offset: 0,
    });
    expect(page1.events.map((e) => e.id)).toEqual(['evt-1', 'evt-2']);
    expect(page1.pagination).toEqual({
      hasMore: true,
      limit: 2,
      nextOffset: 2,
      offset: 0,
    });

    const page2 = projectEventsSnapshotAtTime(snapshot, nowMs, {
      limit: 2,
      offset: 2,
    });
    expect(page2.events.map((e) => e.id)).toEqual(['evt-3']);
    expect(page2.pagination).toEqual({
      hasMore: false,
      limit: 2,
      nextOffset: null,
      offset: 2,
    });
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

    // Malformed base64url signature must map to 401, not 500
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

  it('coalesces unknown-kid refreshes and negative-caches unknown kids to prevent JWKS amplification', async () => {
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
    const makeUnknownKidToken = (kid: string) =>
      signEs256Jwt(
        keyPair.privateKey,
        { alg: 'ES256', kid, typ: 'JWT' },
        {
          sub: validUserId,
          role: 'authenticated',
          aud: 'authenticated',
          iss: 'https://proj.supabase.co/auth/v1',
          exp: Math.floor((nowMs + 60_000) / 1000),
        }
      );

    const [t1, t2, t3] = await Promise.all([
      makeUnknownKidToken('bad-kid-1'),
      makeUnknownKidToken('bad-kid-2'),
      makeUnknownKidToken('bad-kid-1'),
    ]);

    const results = await Promise.allSettled([
      verifySupabaseAccessTokenWithJwks(`Bearer ${t1}`, {
        supabaseUrl: 'https://proj.supabase.co',
        nowMs,
        fetchImpl: fetchMock,
      }),
      verifySupabaseAccessTokenWithJwks(`Bearer ${t2}`, {
        supabaseUrl: 'https://proj.supabase.co',
        nowMs,
        fetchImpl: fetchMock,
      }),
      verifySupabaseAccessTokenWithJwks(`Bearer ${t3}`, {
        supabaseUrl: 'https://proj.supabase.co',
        nowMs,
        fetchImpl: fetchMock,
      }),
    ]);

    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    // Only 1 initial fetch happened; cooldown + single-flight prevented N fetches
    expect(jwksCalls).toBe(1);
  });
});
