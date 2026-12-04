import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { logger } from '@/lib/logger';
import { confirmQuizAdmissionLaunch } from './confirm-quiz-admission-launch';

vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));

const input = {
  admissionSettlementVersion: 'v2_edge_manifest',
  backendMode: 'edge_rooms',
  eventId: 'event-1',
  mode: 'live',
} as const;

beforeEach(() => {
  vi.stubEnv('QUIZ_EDGE_WORKER_URL', 'https://quiz.example/');
  vi.stubEnv('QUIZ_INTERNAL_COORDINATOR_SECRET', 'worker-secret');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it('requests one authenticated bounded source refresh and refuses redirects', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetch);

  await confirmQuizAdmissionLaunch(input);

  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    'https://quiz.example/api/quiz/admin/heartbeat',
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer worker-secret',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        eventId: input.eventId,
        refreshAdmissionSource: true,
      }),
      redirect: 'error',
      signal: expect.any(AbortSignal),
    }
  );
  expect(logger.warn).not.toHaveBeenCalled();
});

it('skips non-live and legacy launches, and skips unconfigured workers', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);

  await confirmQuizAdmissionLaunch({ ...input, mode: 'test' });
  await confirmQuizAdmissionLaunch({ ...input, backendMode: 'postgres' });
  await confirmQuizAdmissionLaunch({
    ...input,
    admissionSettlementVersion: 'v1_pg_admissions',
  });
  vi.stubEnv('QUIZ_INTERNAL_COORDINATOR_SECRET', '');
  await confirmQuizAdmissionLaunch(input);

  expect(fetch).not.toHaveBeenCalled();
});

it('keeps the committed launch intact on HTTP and transport failures', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ error: 'unavailable' }, { status: 503 })
    )
    .mockRejectedValueOnce(new Error('transport failed'));
  vi.stubGlobal('fetch', fetch);

  await expect(confirmQuizAdmissionLaunch(input)).resolves.toBeUndefined();
  await expect(confirmQuizAdmissionLaunch(input)).resolves.toBeUndefined();

  expect(logger.warn).toHaveBeenNthCalledWith(1, {
    event: 'quiz_admission_launch_confirmation_failed',

    message: 'Quiz admission source confirmation will retry in the Worker.',
    eventId: input.eventId,
    status: 503,
  });
  expect(logger.warn).toHaveBeenNthCalledWith(2, {
    event: 'quiz_admission_launch_confirmation_failed',

    message: 'Quiz admission source confirmation will retry in the Worker.',
    eventId: input.eventId,
  });
});
