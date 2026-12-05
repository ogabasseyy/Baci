import { afterEach, expect, it, vi } from 'vitest';
import { configureQuizEdge } from '@/lib/quiz/quiz-edge-provision.test-fixtures';
import { launchMerchantQuizDraftV2 } from './quiz-launch-v2';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('stops an unapproved manifest launch before provisioning the Worker or launching the event', async () => {
  configureQuizEdge();
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  const rpc = vi.fn().mockResolvedValue({
    data: null,
    error: {
      code: 'QZ074',
      message: 'quiz_edge_manifest_launch_approval_required',
    },
  });

  const result = await launchMerchantQuizDraftV2({
    input: {
      admissionSettlementVersion: 'v2_edge_manifest',
      answerKeyReview: { questions: [{ correctOptionId: 'a', position: 1 }] },
      backendMode: 'edge_rooms',
      confirmActivation: true,
      eventId: '11111111-1111-4111-8111-111111111111',
      maxAttempts: 1,
      mode: 'live',
      regulatoryCompliance: {
        basis: 'free_skill_competition',
        evidenceReference: 'Synthetic evidence',
        jurisdiction: 'NG-LA',
      },
      rulesVersion: 'live-v1',
      timePerQuestionSeconds: 10,
      timeZone: 'Africa/Lagos',
      timing: { kind: 'immediate', liveWindowSeconds: 60 },
      variantsPerQuestion: 3,
    },
    merchantId: 'merchant-1',
    supabase: { rpc } as never,
  });

  expect(result).toEqual({
    code: 'QUIZ_EDGE_ARCHIVE_APPROVAL_REQUIRED',
    message: 'This quiz needs archive retention approval before launch.',
    ok: false,
  });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith(
    'prepare_quiz_edge_immediate_launch_v3',
    expect.objectContaining({
      p_admission_settlement_version: 'v2_edge_manifest',
      p_duration_seconds: 60,
    })
  );
  expect(fetchSpy).not.toHaveBeenCalled();
});
