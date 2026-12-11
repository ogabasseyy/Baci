import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { requireQuizUser } from '@/app/api/quiz/_shared/route-auth';
import { readQuizManifestAttempt } from '@/lib/quiz/read-quiz-manifest-attempt';
import { GET } from './route';

vi.mock('@/app/api/quiz/_shared/route-auth', () => ({
  requireQuizUser: vi.fn(),
  invalidInputResponse: () => new Response(null, { status: 400 }),
  rpcErrorResponse: () => new Response(null, { status: 500 }),
}));
vi.mock('@/lib/quiz/read-quiz-manifest-attempt', () => ({
  readQuizManifestAttempt: vi.fn(),
}));

const attemptId = '11111111-1111-4111-8111-111111111111';
const eventId = '22222222-2222-4222-8222-222222222222';
const userId = '33333333-3333-4333-8333-333333333333';
const customerId = '44444444-4444-4444-8444-444444444444';
const roomId = `${eventId}:room-0000`;
const rpc = vi.fn();
const breakdown = [
  {
    questionText: 'A question?',
    selectedOptionLabel: null,
    correctOptionLabel: 'The answer',
    isCorrect: false,
  },
];

function request(search = `eventId=${eventId}`) {
  return GET(
    new NextRequest(
      `https://shop.test/api/quiz/attempts/${attemptId}/breakdown?${search}`,
      {
        headers: { 'X-Baci-Quiz-Contract': '2' },
      }
    ),
    { params: Promise.resolve({ attemptId }) }
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireQuizUser).mockResolvedValue({
    response: null,
    authMethod: 'bearer',
    user: { id: userId },
    supabase: { rpc } as never,
  });
});

it('rejects unauthenticated requests before asking for a breakdown', async () => {
  vi.mocked(requireQuizUser).mockResolvedValue({
    response: new NextResponse(null, { status: 401 }),
    user: null,
    supabase: null,
  });
  expect((await request()).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
});

it('requires the event and exact attempt and returns a private breakdown', async () => {
  expect((await request('')).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValue({ data: { kind: 'postgres', breakdown }, error: null });
  const response = await request();
  expect(rpc).toHaveBeenCalledWith('get_quiz_attempt_answer_breakdown_v2', {
    p_attempt_id: attemptId,
    p_event_id: eventId,
  });
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ breakdown });
});

it('never attempts an Edge read when the DB reports missing or unpublished', async () => {
  rpc.mockResolvedValue({ data: null, error: null });
  expect((await request()).status).toBe(404);
  expect(readQuizManifestAttempt).not.toHaveBeenCalled();
});

it('uses the authenticated user and trusted room for Edge and returns unavailable when Edge declines', async () => {
  rpc.mockResolvedValue({
    data: { kind: 'edge', customerId, roomId },
    error: null,
  });
  vi.mocked(readQuizManifestAttempt)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ breakdown });
  expect((await request()).status).toBe(404);
  expect(readQuizManifestAttempt).toHaveBeenCalledWith({
    kind: 'answer-breakdown',
    attemptId,
    eventId,
    roomId,
    customerId,
    userId,
  });
  expect(await (await request()).json()).toEqual({ breakdown });
});

it('allows retry after an Edge transport failure', async () => {
  rpc.mockResolvedValue({
    data: { kind: 'edge', customerId, roomId },
    error: null,
  });
  vi.mocked(readQuizManifestAttempt).mockRejectedValueOnce(
    new Error('timeout')
  );
  expect((await request()).status).toBe(503);
});

it('returns a generic server error when the database call fails', async () => {
  rpc.mockResolvedValue({
    data: null,
    error: new Error('Database unavailable'),
  });
  expect((await request()).status).toBe(500);
  expect(readQuizManifestAttempt).not.toHaveBeenCalled();
});
