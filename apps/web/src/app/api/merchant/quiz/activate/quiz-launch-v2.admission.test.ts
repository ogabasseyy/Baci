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
  rollback.mockResolvedValue({ ok: false });

  await launchMerchantQuizDraftV2({
    input,
    merchantId: 'merchant-1',
    supabase: { rpc } as never,
  });

  expect(rollback).toHaveBeenCalledOnce();
  expect(confirm).not.toHaveBeenCalled();
});
