import { afterEach, describe, expect, it, vi } from 'vitest';
import { type EdgeCheckInDeps, handleEdgeCheckInPost } from './edge-check-in';
import { signQuizPlayerPass } from './player-pass';
import * as jwks from './supabase-jwks';

const SECRET = 'test-edge-check-in-secret-32-chars!';
const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const MERCHANT_ID = '22222222-2222-4222-8222-222222222222';
const REQUEST_ID = '33333333-3333-4333-8333-333333333333';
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

describe('handleEdgeCheckInPost', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('admits a live quiz player deterministically on edge and mints a bqt1 ticket', async () => {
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

    const res = await handleEdgeCheckInPost(
      makeRequest(pass),
      new URL(`https://edge.example/api/quiz/events/${EVENT_ID}/check-in`),
      EVENT_ID,
      {
        supabaseUrl: 'https://proj.supabase.co',
        ticketSecret: SECRET,
        nowMs: NOW_MS,
        readJsonBody: async (req) => req.json(),
        jsonResponse: (data, status = 200) =>
          new Response(JSON.stringify(data), { status }),
        getCoordinatorStub: (name) => ({
          fetch: async () => {
            if (name.startsWith('events-snapshot:')) {
              return new Response(
                JSON.stringify({
                  events: [
                    {
                      id: EVENT_ID,
                      merchantId: MERCHANT_ID,
                      mode: 'live',
                      status: 'scheduled',
                      startsAt: '2026-12-01T09:00:00.000Z',
                      endsAt: '2026-12-01T09:15:00.000Z',
                      maxAttempts: 1,
                      rulesVersion: 'v2',
                      roomCount: 8,
                    },
                  ],
                }),
                { status: 200 }
              );
            }
            return new Response(
              JSON.stringify({ deletedCustomerIds: [], cancelledEvents: [] }),
              { status: 200 }
            );
          },
        }),
      }
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.backendMode).toBe('edge_rooms');
    expect(body.leaderboardUsername).toBe('Ada');
    expect(String(body.ticket).startsWith('bqt1.')).toBe(true);
    expect(String(body.roomId)).toMatch(/^room-000[1-8]$/);
  });

  it('rejects test-mode events with 422 and deleted customers with 403', async () => {
    vi.spyOn(jwks, 'verifySupabaseAccessTokenWithJwks').mockResolvedValue({
      userId: 'user-1',
      role: 'authenticated',
      expiresAtMs: NOW_MS + 60_000,
    });
    const pass = await signQuizPlayerPass(
      {
        userId: 'user-1',
        customerId: 'cust-deleted',
        merchantId: MERCHANT_ID,
        leaderboardUsername: 'Ada',
        ageVerified: true,
        issuedAtMs: NOW_MS - 1_000,
        expiresAtMs: NOW_MS + 86_400_000,
      },
      SECRET
    );

    const makeDeps = (mode: 'live' | 'test'): EdgeCheckInDeps => ({
      supabaseUrl: 'https://proj.supabase.co',
      ticketSecret: SECRET,
      nowMs: NOW_MS,
      readJsonBody: async <T>(req: Request) => (await req.json()) as T,
      jsonResponse: (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), { status }),
      getCoordinatorStub: (name: string) => ({
        fetch: async () => {
          if (name.startsWith('events-snapshot:')) {
            return new Response(
              JSON.stringify({
                events: [
                  {
                    id: EVENT_ID,
                    merchantId: MERCHANT_ID,
                    mode,
                    status: 'scheduled',
                    startsAt: '2026-12-01T09:00:00.000Z',
                    endsAt: '2026-12-01T09:15:00.000Z',
                    maxAttempts: 1,
                    rulesVersion: 'v2',
                  },
                ],
              }),
              { status: 200 }
            );
          }
          return new Response(
            JSON.stringify({
              deletedCustomerIds: ['cust-deleted'],
              cancelledEvents: [],
            }),
            { status: 200 }
          );
        },
      }),
    });

    await expect(
      handleEdgeCheckInPost(
        makeRequest(pass),
        new URL(`https://edge.example/api/quiz/events/${EVENT_ID}/check-in`),
        EVENT_ID,
        makeDeps('test')
      )
    ).rejects.toMatchObject({
      code: 'QUIZ_EDGE_CHECK_IN_LIVE_ONLY',
      status: 422,
    });

    await expect(
      handleEdgeCheckInPost(
        makeRequest(pass),
        new URL(`https://edge.example/api/quiz/events/${EVENT_ID}/check-in`),
        EVENT_ID,
        makeDeps('live')
      )
    ).rejects.toMatchObject({ code: 'QUIZ_CUSTOMER_DELETED', status: 403 });
  });
});
