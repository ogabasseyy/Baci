import { randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireQuizUser: vi.fn(),
  requireQuizCsrf: vi.fn(),
  requireQuizV2Contract: vi.fn(),
  requireQuizV2Runtime: vi.fn(),
  enforceQuizStartGuards: vi.fn(),
  resolveQuizDevice: vi.fn(),
  getQuizEdgeWorkerUrl: vi.fn(),
  getQuizTicketSecret: vi.fn(),
  rpc: vi.fn(),
}));

type QuizRouteHelpersModule =
  typeof import('@/app/api/quiz/_shared/route-helpers');
type QuizV2ContractModule =
  typeof import('@/app/api/quiz/_shared/quiz-v2-contract');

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
  getQuizTicketSecret: mocks.getQuizTicketSecret,
}));

import { claimQuizPlayerPassToken } from '@/lib/quiz/claim-quiz-player-pass-token';
import { POST as issuePlayerPass } from './route';

vi.mock('@/lib/quiz/claim-quiz-player-pass-token', () => ({
  claimQuizPlayerPassToken: vi.fn(),
}));

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const CUSTOMER_ID = '33333333-3333-4333-8333-333333333333';
const MERCHANT_ID = '44444444-4444-4444-8444-444444444444';
const REQ_ID = '66666666-6666-4666-8666-666666666666';
const DEVICE_HASH = 'a'.repeat(64);
const TICKET_SECRET = randomBytes(32).toString('hex');

const VALID_BODY = {
  acceptedRulesVersion: 'live-v1',
  termsAccepted: true,
  checkInRequestId: REQ_ID,
  appVersion: '2.11.0',
  platform: 'android',
  integrityTier: 'device',
  expectedUserId: USER_ID,
};

describe('player pass prewarming', () => {
  it('never creates an admission for an unpinned event and never signs an unattested pass', async () => {
    vi.stubEnv('QUIZ_EDGE_ADMISSION_ENABLED', 'true');
    try {
      mocks.requireQuizUser.mockResolvedValue({
        user: { id: USER_ID },
        authMethod: 'bearer',
        supabase: { rpc: mocks.rpc },
      });
      mocks.requireQuizCsrf.mockResolvedValue(null);
      mocks.requireQuizV2Contract.mockReturnValue(null);
      mocks.requireQuizV2Runtime.mockResolvedValue(null);
      mocks.enforceQuizStartGuards.mockResolvedValue(undefined);
      mocks.resolveQuizDevice.mockReturnValue({ deviceHash: DEVICE_HASH });
      mocks.getQuizEdgeWorkerUrl.mockReturnValue('https://edge.example');
      mocks.getQuizTicketSecret.mockReturnValue(TICKET_SECRET);
      const issue = () =>
        issuePlayerPass(
          new NextRequest(
            `https://example.com/api/quiz/events/${EVENT_ID}/player-pass`,
            {
              method: 'POST',
              headers: {
                'X-Baci-Quiz-Device-Fingerprint': 'f'.repeat(64),
                'X-Firebase-AppCheck': 'synthetic-limited-token',
              },
              body: JSON.stringify({ ...VALID_BODY, termsAccepted: false }),
            }
          ),
          { params: Promise.resolve({ eventId: EVENT_ID }) }
        );
      const claim = vi
        .mocked(claimQuizPlayerPassToken)
        .mockResolvedValue('denied');
      mocks.rpc.mockClear().mockResolvedValue({ data: null, error: null });
      expect(await (await issue()).json()).toEqual({ enabled: false });
      expect(mocks.rpc).toHaveBeenCalledTimes(1);
      expect(claim).not.toHaveBeenCalled();
      mocks.rpc.mockResolvedValue({
        data: null,
        error: { code: '42501', message: 'verified_email_required' },
      });
      const emailRequired = await issue();
      expect(emailRequired.status).toBe(403);
      expect(await emailRequired.json()).toMatchObject({
        code: 'QUIZ_VERIFIED_EMAIL_REQUIRED',
      });
      mocks.rpc.mockResolvedValue({
        data: {
          eventId: EVENT_ID,
          userId: USER_ID,
          customerId: CUSTOMER_ID,
          merchantId: MERCHANT_ID,
          roomId: 'room',
          roomIndex: 0,
          mode: 'live',
          leaderboardUsername: 'Player',
          normalizedEmail: 'player@example.com',
          emailIdentityRevision: 12,
        },
        error: null,
      });
      expect((await issue()).status).toBe(401);
      claim.mockResolvedValueOnce('unavailable');
      expect((await issue()).status).toBe(500);
      claim.mockResolvedValueOnce('accepted');
      const res = await issue();
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toContain('no-store');
      const credentials = await res.json();
      expect(credentials.pass).toMatch(/^bqp1\./);
      expect(credentials.ticket).toBeUndefined();
      expect(claim).toHaveBeenCalledWith(
        'https://edge.example',
        'synthetic-limited-token',
        {
          eventId: EVENT_ID,
          userId: USER_ID,
          deviceHash: DEVICE_HASH,
          checkInRequestId: REQ_ID,
        }
      );

      expect(mocks.rpc).not.toHaveBeenCalledWith(
        'check_in_quiz_event_v2',
        expect.anything()
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
