import { afterEach, describe, expect, it, vi } from 'vitest';
import { QuizRoomError } from './contracts';
import {
  handleEdgeCheckInPost,
  hashNormalizedQuizEmailEdge,
} from './edge-check-in';
import { computePepperedDeviceHash } from './edge-check-in-guards';
import { resetEdgeControlStateCacheForTests } from './edge-sharded-admission';
import { computeOriginCompatibleRoomIndex, formatEdgeRoomId } from './pg-hash';
import { signQuizPlayerPass } from './player-pass';
import * as jwks from './supabase-jwks';

const SECRET = 'test-edge-check-in-secret-32-chars!';
const PEPPER = 'test-device-hash-pepper-32-chars!!';
const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const MERCHANT_ID = '22222222-2222-4222-8222-222222222222';
const REQUEST_ID = '33333333-3333-4333-8333-333333333333';
const ADMISSION_ID = '44444444-4444-4444-8444-444444444444';
const FP = 'a'.repeat(64);
const NOW_MS = Date.parse('2026-12-01T08:55:00.000Z');
const LIVE_SNAPSHOT = {
  merchantId: MERCHANT_ID,
  events: [
    {
      id: EVENT_ID,
      backendMode: 'edge_rooms',
      mode: 'live',
      status: 'scheduled',
      startsAt: '2026-12-01T09:00:00.000Z',
      endsAt: '2026-12-01T09:15:00.000Z',
      maxAttempts: 1,
      rulesVersion: 'v2',
    },
  ],
  eventEdgeMeta: {
    [EVENT_ID]: {
      expectedRoomCount: 8,
      maxEntrants: null,
      prizeApproved: true,
    },
  },
  guardPolicy: {
    phase: '1a',
    productionApproved: true,
    appAttestationMode: 'off',
  },
};

function makeRequest(pass: string, extraHeaders?: Record<string, string>) {
  return new Request(
    `https://edge.example/api/quiz/events/${EVENT_ID}/check-in`,
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer supa-jwt',
        'Content-Type': 'application/json',
        'X-Baci-Quiz-Contract': '2',
        'X-Baci-Quiz-Device-Fingerprint': FP,
        'X-Baci-Quiz-Player-Pass': pass,
        ...extraHeaders,
      },
      body: JSON.stringify({
        acceptedRulesVersion: 'v2',
        appVersion: '2.1.686',
        checkInRequestId: REQUEST_ID,
        expectedUserId: 'user-1',
        integrityTier: 'device',
        platform: 'ios',
        termsAccepted: true,
      }),
    }
  );
}

function makeAuthFetch(authEmail: string, custEmail: string): typeof fetch {
  return (async (input: RequestInfo | URL) =>
    new Response(
      JSON.stringify(
        String(input).includes('/rest/v1/customers')
          ? [{ id: 'cust-1', email: custEmail }]
          : { id: 'user-1', email: authEmail }
      ),
      { status: 200 }
    )) as unknown as typeof fetch;
}

describe('handleEdgeCheckInPost', () => {
  afterEach(() => {
    resetEdgeControlStateCacheForTests();
    vi.restoreAllMocks();
  });

  it('authenticates before parsing body and enforces v2 contract (426)', async () => {
    vi.spyOn(jwks, 'verifySupabaseAccessTokenWithJwks').mockRejectedValueOnce(
      new QuizRoomError('QUIZ_AUTH_REQUIRED', 'Missing bearer token', 401)
    );
    const readJsonBody = vi.fn();
    const baseDeps = {
      supabaseUrl: 'https://proj.supabase.co',
      ticketSecret: SECRET,
      deviceHashPepper: PEPPER,
      readJsonBody,
      jsonResponse: (d: unknown, s = 200) =>
        new Response(JSON.stringify(d), { status: s }),
      getCoordinatorStub: () => ({
        fetch: vi.fn() as unknown as typeof fetch,
      }),
    };
    const url = new URL(
      `https://edge.example/api/quiz/events/${EVENT_ID}/check-in`
    );
    await expect(
      handleEdgeCheckInPost(
        new Request(url, { method: 'POST', body: 'not-json' }),
        url,
        EVENT_ID,
        baseDeps
      )
    ).rejects.toMatchObject({ code: 'QUIZ_AUTH_REQUIRED', status: 401 });
    expect(readJsonBody).not.toHaveBeenCalled();

    vi.spyOn(jwks, 'verifySupabaseAccessTokenWithJwks').mockResolvedValueOnce({
      userId: 'user-1',
      role: 'authenticated',
      expiresAtMs: NOW_MS + 60_000,
    });
    await expect(
      handleEdgeCheckInPost(
        makeRequest('bqp1.a.b', { 'X-Baci-Quiz-Contract': '1' }),
        url,
        EVENT_ID,
        baseDeps
      )
    ).rejects.toMatchObject({
      code: 'QUIZ_CONTRACT_UPGRADE_REQUIRED',
      status: 426,
    });
  });

  it('admits via raw snapshot, native:<fp> device hash, 256-way sharded DOs, and PG-compatible room ID', async () => {
    vi.spyOn(jwks, 'verifySupabaseAccessTokenWithJwks').mockResolvedValue({
      userId: 'user-1',
      role: 'authenticated',
      expiresAtMs: NOW_MS + 60_000,
    });
    const adaEmailHash = await hashNormalizedQuizEmailEdge('ada@example.com');
    const pass = await signQuizPlayerPass(
      {
        userId: 'user-1',
        customerId: 'cust-1',
        merchantId: MERCHANT_ID,
        leaderboardUsername: 'Ada',
        normalizedEmailHash: adaEmailHash,
        ageVerified: true,
        issuedAtMs: NOW_MS - 1_000,
        expiresAtMs: NOW_MS + 86_400_000,
      },
      SECRET
    );

    const shardNames: string[] = [];
    const res = await handleEdgeCheckInPost(
      makeRequest(pass),
      new URL(`https://edge.example/api/quiz/events/${EVENT_ID}/check-in`),
      EVENT_ID,
      {
        supabaseUrl: 'https://proj.supabase.co',
        supabaseAnonKey: 'anon-key',
        ticketSecret: SECRET,
        deviceHashPepper: PEPPER,
        nowMs: NOW_MS,
        fetchImpl: makeAuthFetch('ada@example.com', 'ada@example.com'),
        readJsonBody: async (req) => req.json(),
        jsonResponse: (data, status = 200, headers?: Record<string, string>) =>
          new Response(JSON.stringify(data), { status, headers }),
        getCoordinatorStub: (name) => ({
          fetch: async (input) => {
            shardNames.push(name);
            if (name.startsWith('events-snapshot:')) {
              return new Response(JSON.stringify(LIVE_SNAPSHOT), {
                status: 200,
              });
            }
            if (String(input).includes('/internal/control-state')) {
              return new Response(
                JSON.stringify({
                  version: 1,
                  updatedAtMs: NOW_MS,
                  cancelledEvents: {},
                  blockedAttemptIds: [],
                  blockedCustomerKeys: [],
                  revokedTesterKeys: [],
                  disqualifiedAttemptIds: [],
                  suppressedAttemptIds: [],
                  deletedCustomerIds: [],
                  publishedEvents: {},
                }),
                { status: 200 }
              );
            }
            if (String(input).includes('/internal/edge-claim-purge')) {
              return new Response(
                JSON.stringify({
                  deleted: false,
                  previous: {
                    deviceHash: await computePepperedDeviceHash(FP, PEPPER),
                    normalizedEmailHash: adaEmailHash,
                    checkInRequestId: REQUEST_ID,
                    provisional: true,
                  },
                }),
                { status: 200 }
              );
            }
            return new Response(
              JSON.stringify({
                ok: true,
                created: true,
                admissionId: ADMISSION_ID,
                reused: false,
                deviceHash: await computePepperedDeviceHash(FP, PEPPER),
                normalizedEmailHashes: adaEmailHash ? [adaEmailHash] : [],
              }),
              { status: 200 }
            );
          },
        }),
      }
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(
      shardNames.some((n) => n.startsWith(`edge-adm-dev:${EVENT_ID}:`))
    ).toBe(true);
    expect(
      shardNames.some((n) => n.startsWith(`edge-adm-email:${EVENT_ID}:`))
    ).toBe(true);
    expect(
      shardNames.some((n) => n.startsWith(`edge-adm-cust:${EVENT_ID}:`))
    ).toBe(true);

    const body = (await res.json()) as Record<string, unknown>;
    const expectedIndex = computeOriginCompatibleRoomIndex(
      EVENT_ID,
      'cust-1',
      8
    );
    expect(body.backendMode).toBe('edge_rooms');
    expect(body.roomIndex).toBe(expectedIndex);
    expect(body.roomId).toBe(formatEdgeRoomId(EVENT_ID, expectedIndex));
    expect(body.admissionId).toBe(ADMISSION_ID);

    const expectedHash = await computePepperedDeviceHash(FP, PEPPER);
    const ticketPayload = JSON.parse(
      atob(
        (String(body.ticket).split('.')[1] ?? '')
          .replace(/-/g, '+')
          .replace(/_/g, '/')
      )
    ) as { deviceHash: string };
    expect(ticketPayload.deviceHash).toBe(expectedHash);
  });

  it('rejects a cached pass with 401 QUIZ_PLAYER_PASS_EXPIRED when live auth email changed', async () => {
    vi.spyOn(jwks, 'verifySupabaseAccessTokenWithJwks').mockResolvedValue({
      userId: 'user-1',
      role: 'authenticated',
      expiresAtMs: NOW_MS + 60_000,
    });
    const oldEmailHash = await hashNormalizedQuizEmailEdge('old@example.com');
    const pass = await signQuizPlayerPass(
      {
        userId: 'user-1',
        customerId: 'cust-1',
        merchantId: MERCHANT_ID,
        leaderboardUsername: 'Ada',
        normalizedEmailHash: oldEmailHash,
        ageVerified: true,
        issuedAtMs: NOW_MS - 1_000,
        expiresAtMs: NOW_MS + 86_400_000,
      },
      SECRET
    );
    const shardNames: string[] = [];
    await expect(
      handleEdgeCheckInPost(
        makeRequest(pass),
        new URL(`https://edge.example/api/quiz/events/${EVENT_ID}/check-in`),
        EVENT_ID,
        {
          supabaseUrl: 'https://proj.supabase.co',
          supabaseAnonKey: 'anon-key',
          ticketSecret: SECRET,
          deviceHashPepper: PEPPER,
          nowMs: NOW_MS,
          fetchImpl: makeAuthFetch('old@example.com', 'new@example.com'),
          readJsonBody: async (req) => req.json(),
          jsonResponse: (d, s = 200) =>
            new Response(JSON.stringify(d), { status: s }),
          getCoordinatorStub: (name) => ({
            fetch: async () => {
              shardNames.push(name);
              if (name.startsWith('events-snapshot:')) {
                return new Response(JSON.stringify(LIVE_SNAPSHOT), {
                  status: 200,
                });
              }
              return new Response('unexpected', { status: 500 });
            },
          }),
        }
      )
    ).rejects.toMatchObject({ code: 'QUIZ_PLAYER_PASS_EXPIRED', status: 401 });
    expect(shardNames.some((n) => n.startsWith('edge-adm-'))).toBe(false);
  });
});
