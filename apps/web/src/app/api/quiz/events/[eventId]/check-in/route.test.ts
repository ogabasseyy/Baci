import { createHmac, randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireQuizUser: vi.fn(),
  requireQuizCsrf: vi.fn(),
  requireQuizV2Contract: vi.fn(),
  requireQuizV2Runtime: vi.fn(),
  enforceQuizStartGuards: vi.fn(),
  resolveQuizDevice: vi.fn(),
  getQuizEdgeWorkerUrl: vi.fn(),
  getQuizTicketSecret: vi.fn(),
  syncOriginAdmissionToEdge: vi.fn(),
  releaseOriginAdmissionOnEdge: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
}));

type QuizRouteHelpersModule =
  typeof import('@/app/api/quiz/_shared/route-helpers');
type QuizV2ContractModule =
  typeof import('@/app/api/quiz/_shared/quiz-v2-contract');
type QuizPlayerPassModule = typeof import('@/lib/quiz/quiz-player-pass');

vi.mock('@/app/api/quiz/_shared/route-helpers', async (importOriginal) => {
  const actual = await importOriginal<QuizRouteHelpersModule>();
  return {
    ...actual,
    requireQuizUser: mocks.requireQuizUser,
    requireQuizCsrf: mocks.requireQuizCsrf,
  };
});

vi.mock('@/app/api/quiz/_shared/quiz-v2-contract', async (importOriginal) => {
  const actual = await importOriginal<QuizV2ContractModule>();
  return {
    ...actual,
    requireQuizV2Contract: mocks.requireQuizV2Contract,
    requireQuizV2Runtime: mocks.requireQuizV2Runtime,
  };
});

vi.mock('@/app/api/quiz/attempts/start/v2-start-guards', () => ({
  enforceQuizStartGuards: mocks.enforceQuizStartGuards,
}));

vi.mock('@/lib/quiz/quiz-device-hash', () => ({
  QUIZ_DEVICE_COOKIE: 'baci_quiz_device',
  resolveQuizDevice: mocks.resolveQuizDevice,
}));

vi.mock('@/lib/quiz/quiz-edge-config', () => ({
  getQuizEdgeWorkerUrl: mocks.getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret: vi.fn(() => 'coord-secret-test'),
  getQuizTicketSecret: mocks.getQuizTicketSecret,
}));

vi.mock('@/lib/quiz/quiz-player-pass', async (importOriginal) => {
  const actual = await importOriginal<QuizPlayerPassModule>();
  return {
    ...actual,
    syncOriginAdmissionToEdge: mocks.syncOriginAdmissionToEdge,
    releaseOriginAdmissionOnEdge: mocks.releaseOriginAdmissionOnEdge,
  };
});

import { POST } from './route';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const CUSTOMER_ID = '33333333-3333-4333-8333-333333333333';
const MERCHANT_ID = '44444444-4444-4444-8444-444444444444';
const ADMISSION_ID = '55555555-5555-4555-8555-555555555555';
const REQ_ID = '66666666-6666-4666-8666-666666666666';
const DEVICE_HASH = 'a'.repeat(64);
const TICKET_SECRET = randomBytes(32).toString('hex');

function makeRequest(body: unknown, headers?: Record<string, string>) {
  return new NextRequest(
    `https://baci.test/api/quiz/events/${EVENT_ID}/check-in`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Baci-Quiz-Contract': '2',
        'X-Baci-Quiz-Device-Fingerprint': 'f'.repeat(64),
        ...headers,
      },
      body: JSON.stringify(body),
    }
  );
}

function postCheckIn(
  body: unknown = VALID_BODY,
  eventId: string = EVENT_ID,
  headers?: Record<string, string>
) {
  return POST(makeRequest(body, headers), {
    params: Promise.resolve({ eventId }),
  });
}

const VALID_BODY = {
  acceptedRulesVersion: 'live-v1',
  termsAccepted: true,
  checkInRequestId: REQ_ID,
  appVersion: '2.11.0',
  platform: 'android',
  integrityTier: 'device',
  expectedUserId: USER_ID,
};

const BASE_ADMISSION = {
  admissionId: ADMISSION_ID,
  eventId: EVENT_ID,
  merchantId: MERCHANT_ID,
  customerId: CUSTOMER_ID,
  userId: USER_ID,
  roomId: `${EVENT_ID}:room-0003`,
  roomIndex: 3,
  leaderboardUsername: 'LagosRunner',
  maxAttempts: 1,
  startsAt: '2026-12-01T18:00:00.000Z',
  endsAt: '2026-12-01T18:10:00.000Z',
  rulesVersion: 'live-v1',
  mode: 'live' as const,
  reused: false,
};

describe('POST /api/quiz/events/[eventId]/check-in', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.from.mockReturnValue({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { id: CUSTOMER_ID, email: 'runner@example.com' },
              error: null,
            }),
          }),
        }),
      }),
    });
    mocks.requireQuizUser.mockResolvedValue({
      user: { id: USER_ID },
      authMethod: 'bearer',
      supabase: { rpc: mocks.rpc, from: mocks.from },
      response: null,
    });
    mocks.requireQuizCsrf.mockResolvedValue(null);
    mocks.requireQuizV2Contract.mockReturnValue(null);
    mocks.requireQuizV2Runtime.mockResolvedValue(null);
    mocks.enforceQuizStartGuards.mockResolvedValue(undefined);
    mocks.resolveQuizDevice.mockReturnValue({ deviceHash: DEVICE_HASH });
    mocks.getQuizEdgeWorkerUrl.mockReturnValue(
      'https://quiz-edge.ogabassey.com'
    );
    mocks.getQuizTicketSecret.mockReturnValue(TICKET_SECRET);
    mocks.syncOriginAdmissionToEdge.mockResolvedValue({
      ok: true,
      reused: false,
    });
    mocks.releaseOriginAdmissionOnEdge.mockResolvedValue(true);
  });

  it('fails closed with 503 when edge worker env is not configured', async () => {
    mocks.getQuizTicketSecret.mockReturnValue(undefined);
    const res = await postCheckIn();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      code: 'QUIZ_EDGE_NOT_CONFIGURED',
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('rejects invalid eventId UUID before calling RPC', async () => {
    const res = await postCheckIn(VALID_BODY, 'not-a-uuid');
    expect(res.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('calls check_in_quiz_event_v2 under RLS and returns signed bqt1 admission ticket', async () => {
    mocks.rpc.mockResolvedValue({ data: BASE_ADMISSION, error: null });
    const res = await postCheckIn();
    expect(res.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('check_in_quiz_event_v2', {
      p_event_id: EVENT_ID,
      p_device_hash: DEVICE_HASH,
      p_accepted_rules_version: 'live-v1',
      p_terms_accepted: true,
      p_check_in_request_id: REQ_ID,
      p_app_version: '2.11.0',
      p_platform: 'android',
      p_integrity_tier: 'device',
    });

    const json = (await res.json()) as {
      backendMode: string;
      edgeBaseUrl: string;
      roomId: string;
      ticket: string;
    };
    expect(json.backendMode).toBe('edge_rooms');
    expect(json.edgeBaseUrl).toBe('https://quiz-edge.ogabassey.com');
    expect(json.roomId).toBe(`${EVENT_ID}:room-0003`);

    const [prefix, encoded, sig] = json.ticket.split('.');
    expect(prefix).toBe('bqt1');
    const expectedSig = createHmac('sha256', TICKET_SECRET)
      .update(`${prefix}.${encoded}`, 'utf8')
      .digest('base64url');
    expect(sig).toBe(expectedSig);

    const decoded = JSON.parse(
      Buffer.from(encoded ?? '', 'base64url').toString('utf8')
    ) as Record<string, unknown>;
    expect(decoded).toMatchObject({
      admissionId: ADMISSION_ID,
      customerId: CUSTOMER_ID,
      eventId: EVENT_ID,
      roomId: `${EVENT_ID}:room-0003`,
      deviceHash: DEVICE_HASH,
      leaderboardUsername: 'LagosRunner',
      mode: 'live',
    });
  });

  it('signs mode=test when the admission projection reports a test event', async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        ...BASE_ADMISSION,
        roomId: `${EVENT_ID}:room-0000`,
        roomIndex: 0,
        leaderboardUsername: 'Tester',
        maxAttempts: 5,
        rulesVersion: 'test-v1',
        mode: 'test',
        reused: true,
      },
      error: null,
    });

    const res = await postCheckIn();
    expect(res.status).toBe(200);
    const [, encoded] = ((await res.json()) as { ticket: string }).ticket.split(
      '.'
    );
    const decoded = JSON.parse(
      Buffer.from(encoded ?? '', 'base64url').toString('utf8')
    ) as Record<string, unknown>;
    expect(decoded.mode).toBe('test');
  });

  it('returns safe error without leaking raw database details on RPC failure', async () => {
    const rawDetail = 'internal_pg_constraint_secret_detail_991';
    mocks.rpc.mockResolvedValue({
      data: null,
      error: {
        code: 'QZ041',
        message: 'quiz_device_limit_reached',
        details: rawDetail,
      },
    });
    const res = await postCheckIn();
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    const bodyText = await res.text();
    expect(bodyText).not.toContain(rawDetail);
    const body = JSON.parse(bodyText) as { code?: string; error?: string };
    expect(typeof body.code).toBe('string');
    expect(typeof body.error).toBe('string');
    expect(body.error?.length).toBeGreaterThan(0);
  });

  it('rejects before check_in_quiz_event_v2 on edge conflict and releases on RPC failure', async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: { found: true, merchant_id: MERCHANT_ID, mode: 'live' },
      error: null,
    });
    mocks.syncOriginAdmissionToEdge.mockResolvedValueOnce({
      ok: false,
      status: 409,
      code: 'QUIZ_DEVICE_LIMIT_REACHED',
      error: 'Device already registered on edge',
    });
    const conflictRes = await postCheckIn();
    expect(conflictRes.status).toBe(409);
    expect(mocks.rpc).not.toHaveBeenCalledWith(
      'check_in_quiz_event_v2',
      expect.anything()
    );

    mocks.rpc
      .mockResolvedValueOnce({
        data: { found: true, merchant_id: MERCHANT_ID, mode: 'live' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: null,
        error: { code: 'QZ002', message: 'quiz_event_not_open' },
      });
    const rpcFailRes = await postCheckIn();
    expect(rpcFailRes.status).toBe(409);
    expect(mocks.releaseOriginAdmissionOnEdge).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: EVENT_ID,
        customerId: CUSTOMER_ID,
        checkInRequestId: REQ_ID,
      })
    );
  });
});
