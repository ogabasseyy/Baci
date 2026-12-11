import { NextRequest } from 'next/server';
import { vi } from 'vitest';
import { resetQuizV2RuntimeCheckForTests } from '@/app/api/quiz/_shared/quiz-v2-contract';
import { requireQuizUser } from '@/app/api/quiz/_shared/route-auth';
import { createQuizResultClaimToken } from '@/lib/quiz/quiz-result-claim';

export const ATTEMPT_ID = '11111111-1111-4111-8111-111111111111';
export const USER_ID = '22222222-2222-4222-8222-222222222222';
export const EVENT_ID = '33333333-3333-4333-8333-333333333333';
export const AVAILABLE_AT = '2026-08-05T10:05:00.000Z';

export function request(eventId?: string) {
  return new NextRequest(
    `https://shop.test/api/quiz/attempts/${ATTEMPT_ID}/result${eventId ? `?eventId=${eventId}` : ''}`,
    { headers: { 'X-Baci-Quiz-Contract': '2' } }
  );
}

export function context(attemptId = ATTEMPT_ID) {
  return { params: Promise.resolve({ attemptId }) };
}

export function authenticated(
  result: { data: unknown; error: unknown },
  award: { data: unknown; error: unknown } = { data: null, error: null }
) {
  const rpc = vi.fn((name: string) => {
    if (name === 'quiz_runtime_contract_version')
      return Promise.resolve({ data: 2, error: null });
    if (name === 'get_quiz_manifest_result_recovery_scope_v2')
      return Promise.resolve(award);
    if (name === 'get_quiz_attempt_prize_claim_v2')
      return Promise.resolve(award);
    return Promise.resolve(result);
  });
  vi.mocked(requireQuizUser).mockResolvedValue({
    authMethod: 'bearer',
    response: null,
    supabase: { rpc },
    user: { id: USER_ID },
  } as never);
  return rpc;
}

export function resetResultRouteTest() {
  resetQuizV2RuntimeCheckForTests();
  vi.clearAllMocks();
  vi.mocked(createQuizResultClaimToken).mockReturnValue('signed-claim');
}
