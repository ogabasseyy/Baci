import { beforeEach, expect, it, vi } from 'vitest';
import type { MerchantQuizActivationV2Input } from '@/schemas/quiz';
import { launchMerchantQuizDraftV2 } from './quiz-launch-v2';

const { confirm, prepare, race, rollback } = vi.hoisted(() => ({
  confirm: vi.fn(),
  prepare: vi.fn(),
  race: vi.fn(),
  rollback: vi.fn(),
}));
vi.mock('@/lib/quiz/confirm-quiz-admission-launch', () => ({
  confirmQuizAdmissionLaunch: confirm,
}));
vi.mock('@/lib/quiz/quiz-launch-edge', () => ({
  prepareEdgeRoomsBeforeLaunch: prepare,
  resolveLateEdgeLaunchFallback: race,
  rollbackEdgeDraftAndAnnotateFailure: rollback,
}));
vi.mock('@/lib/expire-product-blog-cache', () => ({
  expireProductBlogCache: vi.fn(),
}));
vi.mock('@/lib/schedule-reservation-product-purge', () => ({
  scheduleReservationProductPurge: vi.fn(),
}));

const input: MerchantQuizActivationV2Input = {
  admissionSettlementVersion: 'v2_edge_manifest',
  answerKeyReview: { questions: [{ correctOptionId: 'a', position: 1 }] },
  backendMode: 'edge_rooms',
  confirmActivation: true,
  eventId: '11111111-1111-4111-8111-111111111111',
  maxAttempts: 1,
  mode: 'live',
  regulatoryCompliance: {
    basis: 'free_skill_competition',
    evidenceReference: 'COUNSEL-2026-08-05',
    jurisdiction: 'NG-LA',
  },
  rulesVersion: 'live-v1',
  timePerQuestionSeconds: 10,
  timeZone: 'Africa/Lagos',
  timing: { kind: 'immediate', liveWindowSeconds: 60 },
  variantsPerQuestion: 3,
};
const event = {
  id: input.eventId,
  slug: 'quiz',
  status: 'active',
  title: 'Quiz',
};
const launched = { ok: true, event };

beforeEach(() => {
  vi.resetAllMocks();
  prepare.mockResolvedValue(null);
});

it('confirms admission only after a successful launch RPC resolves', async () => {
  const rpc = vi.fn(async () => {
    expect(confirm).not.toHaveBeenCalled();
    return { data: event, error: null };
  });

  await expect(
    launchMerchantQuizDraftV2({
      input,
      merchantId: 'merchant-1',
      supabase: { rpc } as never,
    })
  ).resolves.toEqual(launched);

  expect(confirm).toHaveBeenCalledOnce();
  expect(confirm).toHaveBeenCalledWith(input);
});

it.each([
  'already launched',
  'racing launch',
])('confirms the observed %s', async (path) => {
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: null, error: { code: 'QZ046' } });
  if (path === 'already launched') prepare.mockResolvedValue(launched);
  else race.mockResolvedValue(launched);

  await expect(
    launchMerchantQuizDraftV2({
      input,
      merchantId: 'merchant-1',
      supabase: { rpc } as never,
    })
  ).resolves.toEqual(launched);

  expect(confirm).toHaveBeenCalledWith(input);
  if (path === 'already launched') expect(rpc).not.toHaveBeenCalled();
  else expect(race).toHaveBeenCalledOnce();
});

it('does not confirm a failed launch', async () => {
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: null, error: { code: 'QZ044' } });

  await launchMerchantQuizDraftV2({
    input,
    merchantId: 'merchant-1',
    supabase: { rpc } as never,
  });

  expect(rollback).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
});

const preparedTiming = {
  startsAt: '2026-08-05T08:00:00.000Z',
  endsAt: '2026-08-05T08:01:00.000Z',
};
const later = new Date('2026-08-05T08:00:15.000Z');

it('passes the prepared timestamps to the live RPC and retains them on launch failure', async () => {
  prepare.mockResolvedValue({ preparedTiming });
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: null, error: { code: 'QZ044' } });
  await expect(
    launchMerchantQuizDraftV2({
      input,
      now: later,
      merchantId: 'merchant-1',
      supabase: { rpc } as never,
    })
  ).resolves.toMatchObject({
    code: 'QUIZ_PRIZE_INVENTORY_UNAVAILABLE',
    ok: false,
  });
  expect(prepare).toHaveBeenCalledWith(
    expect.objectContaining({
      launchConfig: expect.objectContaining({ immediateDurationSeconds: 60 }),
    })
  );
  expect(rpc).toHaveBeenCalledWith(
    'launch_quiz_event_v2',
    expect.objectContaining({
      p_starts_at: preparedTiming.startsAt,
      p_ends_at: preparedTiming.endsAt,
    })
  );
  expect(rollback).not.toHaveBeenCalled();
});

it.each([
  true,
  false,
])('retains the test preparation on write error or missing acknowledgement (%s)', async (failed) => {
  prepare.mockResolvedValue({ preparedTiming });
  const query = {
    update: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({
      data: null,
      error: failed ? { code: 'XX000' } : null,
    }),
  };
  const from = vi.fn(() => query);
  race.mockResolvedValue(null);
  await expect(
    launchMerchantQuizDraftV2({
      input: {
        ...input,
        mode: 'test',
        admissionSettlementVersion: 'v1_pg_admissions',
        rulesVersion: 'test-v1',
      },
      now: later,
      merchantId: 'merchant-1',
      supabase: { from } as never,
    })
  ).resolves.toMatchObject({ code: 'QUIZ_LAUNCH_FAILED', ok: false });
  expect(query.update).toHaveBeenCalledWith(
    expect.objectContaining({
      starts_at: preparedTiming.startsAt,
      ends_at: preparedTiming.endsAt,
    })
  );
  expect(rollback).not.toHaveBeenCalled();
});
