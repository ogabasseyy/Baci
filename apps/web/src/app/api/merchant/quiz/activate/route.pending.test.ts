import { QUIZ_TEST_RULES_VERSION } from '@baci/shared/constants';
import type { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { POST } from './route';

vi.mock('../generate/quiz-generate-helpers', () => ({
  authorizeMerchantQuizRequest: vi.fn(async () => ({
    merchantId: 'merchant',
    supabase: {},
  })),
  recordMerchantQuizAnswerKeyReview: vi.fn(async () => true),
}));

vi.mock('./quiz-launch-v2', () => ({
  launchMerchantQuizDraftV2: vi.fn(async () => ({
    code: 'QUIZ_EDGE_RANK_PROJECTION_PENDING',
    message: 'Retry the launch with the same settings.',
    ok: false,
  })),
}));

it('returns a retry hint when edge launch preparation is still pending', async () => {
  const request = new Request('https://quiz.test/api/merchant/quiz/activate', {
    method: 'POST',
    body: JSON.stringify({
      answerKeyReview: { questions: [{ correctOptionId: 'a', position: 1 }] },
      backendMode: 'edge_rooms',
      confirmActivation: true,
      eventId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      maxAttempts: 1,
      mode: 'test',
      rulesVersion: QUIZ_TEST_RULES_VERSION,
      timePerQuestionSeconds: 10,
      timeZone: 'Africa/Lagos',
      timing: { kind: 'immediate', liveWindowSeconds: 60 },
      variantsPerQuestion: 1,
    }),
  }) as NextRequest;
  const response = await POST(request);
  expect(response.status).toBe(503);
  expect(response.headers.get('Retry-After')).toBe('5');
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  await expect(response.json()).resolves.toEqual({
    code: 'QUIZ_EDGE_RANK_PROJECTION_PENDING',
    error: 'Retry the launch with the same settings.',
  });
});
