import { afterEach, describe, expect, it, vi } from 'vitest';
import { type EdgeCheckInDeps, handleEdgeCheckInPost } from './edge-check-in';
import { resetEdgeControlStateCacheForTests } from './edge-sharded-admission';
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

function makeRequest(pass: string) {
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

describe('handleEdgeCheckInPost production & snapshot guards', () => {
  afterEach(() => {
    resetEdgeControlStateCacheForTests();
    vi.restoreAllMocks();
  });

  it('rejects capped events, missing guardPolicy, unapproved prod, missing attestation, revoked session, and blocked customers', async () => {
    vi.spyOn(jwks, 'verifySupabaseAccessTokenWithJwks').mockResolvedValue({
      userId: 'user-1',
      role: 'authenticated',
      expiresAtMs: NOW_MS + 60_000,
    });
    const pass = await signQuizPlayerPass(
      {
        userId: 'user-1',
        customerId: 'cust-1',
        merchantId: MERCHANT_ID,
        leaderboardUsername: 'Ada',
        ageVerified: true,
        issuedAtMs: NOW_MS - 1_000,
        expiresAtMs: NOW_MS + 86_400_000,
      },
      SECRET
    );

    const runWith = (
      snapshotOverrides: Record<string, unknown>,
      extraDeps: Partial<EdgeCheckInDeps> = {},
      blockedCustomerKeys: string[] = []
    ) =>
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
          fetchImpl: (async (input: RequestInfo | URL) =>
            new Response(
              JSON.stringify(
                String(input).includes('/rest/v1/customers')
                  ? [
                      {
                        id: 'cust-1',
                        email: null,
                        date_of_birth: '1995-05-01',
                        username: 'Ada',
                      },
                    ]
                  : { id: 'user-1', email: null }
              ),
              { status: 200 }
            )) as unknown as typeof fetch,
          readJsonBody: async <T>(req: Request) => (await req.json()) as T,
          jsonResponse: (data: unknown, status = 200) =>
            new Response(JSON.stringify(data), { status }),
          getCoordinatorStub: (name) => ({
            fetch: async (input) => {
              if (name.startsWith('events-snapshot:')) {
                return new Response(
                  JSON.stringify({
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
                        edgeCheckInReady: true,
                      },
                    },
                    guardPolicy: {
                      phase: '1a',
                      productionApproved: true,
                      appAttestationMode: 'off',
                    },
                    ...snapshotOverrides,
                  }),
                  { status: 200 }
                );
              }
              if (String(input).includes('/internal/control-state')) {
                return new Response(
                  JSON.stringify({
                    version: 1,
                    updatedAtMs: NOW_MS,
                    cancelledEvents: {},
                    blockedAttemptIds: [],
                    blockedCustomerKeys,
                    revokedTesterKeys: [],
                    disqualifiedAttemptIds: [],
                    suppressedAttemptIds: [],
                    deletedCustomerIds: [],
                    publishedEvents: {},
                  }),
                  { status: 200 }
                );
              }
              return new Response(
                JSON.stringify({
                  ok: true,
                  admissionId: ADMISSION_ID,
                  reused: false,
                }),
                { status: 200 }
              );
            },
          }),
          ...extraDeps,
        }
      );

    await expect(
      runWith({
        eventEdgeMeta: {
          [EVENT_ID]: {
            expectedRoomCount: 4,
            maxEntrants: 100,
            prizeApproved: true,
          },
        },
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_EDGE_CHECK_IN_ORIGIN_REQUIRED',
      status: 422,
    });

    await expect(runWith({ guardPolicy: undefined })).rejects.toMatchObject({
      code: 'QUIZ_EDGE_CHECK_IN_UNAVAILABLE',
      status: 422,
    });

    await expect(
      runWith({
        guardPolicy: {
          phase: 'production',
          productionApproved: false,
          appAttestationMode: 'off',
        },
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_PRODUCTION_NOT_APPROVED',
      status: 403,
    });

    await expect(
      runWith({
        guardPolicy: {
          phase: 'production',
          productionApproved: true,
          appAttestationMode: 'enforce',
        },
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_APP_ATTESTATION_REQUIRED',
      status: 403,
    });

    await expect(
      runWith(
        {},
        {
          fetchImpl: (async () =>
            new Response('{}', { status: 401 })) as unknown as typeof fetch,
        }
      )
    ).rejects.toMatchObject({ code: 'QUIZ_SESSION_REVOKED', status: 401 });

    await expect(runWith({}, {}, [`${EVENT_ID}:cust-1`])).rejects.toMatchObject(
      { code: 'QUIZ_CUSTOMER_DELETED', status: 403 }
    );
  });
});
