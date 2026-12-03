import { NextRequest, NextResponse } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';
import { requireQuizUser } from '@/app/api/quiz/_shared/route-helpers';
import { handleQuizCheckIn } from './handler';

vi.mock('@/app/api/quiz/_shared/route-helpers', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/app/api/quiz/_shared/route-helpers')
  >()),
  requireQuizUser: vi.fn(),
}));

afterEach(() => vi.unstubAllEnvs());

it.each([
  true,
  false,
])('requires a fresh session before pass or admission issuance (bootstrapOnly=%s)', async (bootstrapOnly) => {
  vi.stubEnv('QUIZ_EDGE_ADMISSION_ENABLED', 'true');
  const denied = NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  vi.mocked(requireQuizUser).mockResolvedValue({
    response: denied,
    supabase: null,
    user: null,
  });
  const request = new NextRequest('https://example.test/quiz', {
    method: 'POST',
  });
  const result = await handleQuizCheckIn(
    request,
    { params: Promise.resolve({ eventId: 'unconfigured' }) },
    bootstrapOnly
  );
  expect(requireQuizUser).toHaveBeenCalledWith(request, {
    requireFreshSession: true,
  });
  expect(result).toBe(denied);
});
