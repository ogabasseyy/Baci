import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuizFinalizationClient } from './quiz-edge-auto-publish-queries';
import type { QuizSweepWatermarks } from './quiz-sweep-watermarks';

const readPriority = vi.hoisted(() => vi.fn());
vi.mock('./quiz-edge-work-priority', () => ({
  readQuizEdgeWorkPriority: readPriority,
}));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));

import {
  resetQuizEdgeWebPublisher,
  runQuizEdgeWebPublisher,
} from './run-quiz-edge-web-publisher';

const client = {} as QuizFinalizationClient;
const publish = (force = false) => runQuizEdgeWebPublisher(client, force);
const response = (pending: boolean) => Response.json({ pending });
const fetchMock = vi.fn<typeof fetch>();

describe('VPS quiz Edge web publisher', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetQuizEdgeWebPublisher();
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://usebaci.com/');
    vi.stubEnv('CRON_SECRET', 'cron-token');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockImplementation(async () => response(false));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('makes no HTTP requests when empty and wakes immediately after a close', async () => {
    using clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    readPriority.mockResolvedValueOnce('idle').mockResolvedValue('retained');
    await publish();
    clock.mockReturnValue(1_000);
    await publish();
    expect(readPriority).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();

    await publish(true);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      'https://usebaci.com/api/quiz/finalize',
      expect.objectContaining({
        headers: {
          Authorization: 'Bearer cron-token',
          'x-quiz-refresh-snapshot': '1',
        },
        method: 'POST',
        redirect: 'error',
        signal: expect.any(AbortSignal),
      })
    );
  });

  it.each([
    401, 404, 405,
  ])('recovers at the bounded cadence after status %i', async (status) => {
    using clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    readPriority.mockResolvedValue('retained');
    fetchMock.mockResolvedValueOnce(new Response(null, { status }));
    await publish();
    clock.mockReturnValue(14_999);
    await publish();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    clock.mockReturnValue(15_000);
    fetchMock.mockResolvedValueOnce(response(true));
    await publish();
    clock.mockReturnValue(16_000);
    await publish(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    clock.mockReturnValue(17_000);
    readPriority.mockResolvedValue('recent');
    await publish();
    clock.mockReturnValue(21_999);
    await publish();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    clock.mockReturnValue(22_000);
    await publish();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('protects credentials from a wrong origin and redirects', async () => {
    using clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://usebaci.com.evil.invalid');
    await publish(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(readPriority).not.toHaveBeenCalled();

    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://usebaci.com');
    readPriority.mockResolvedValue('retained');
    fetchMock.mockRejectedValueOnce(new TypeError('unexpected redirect'));
    await publish();
    clock.mockReturnValue(15_000);
    await publish();
    expect(
      fetchMock.mock.calls.map(([url, options]) => [url, options?.redirect])
    ).toEqual(
      Array.from({ length: 2 }, () => [
        'https://usebaci.com/api/quiz/finalize',
        'error',
      ])
    );
  });
  it('wakes on the database close watermark once even if cache recovery has not advanced', async () => {
    using clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    const boundary = (floor: string) => ({
      status: 'ok' as const,
      floor,
      boundarySnapshots: new Map(),
    });
    const initial: QuizSweepWatermarks = {
      events: boundary('2026-12-05T09:00:00Z'),
      reservations: boundary('2026-12-05T09:00:00Z'),
      awards: boundary('2026-12-05T09:00:00Z'),
      hasProbeFailure: false,
    };
    const updated = { ...initial, events: boundary('2026-12-05T09:00:02Z') };
    readPriority.mockResolvedValue('retained');
    await runQuizEdgeWebPublisher(client, false, initial);
    clock.mockReturnValue(2_000);
    await runQuizEdgeWebPublisher(client, false, updated);
    clock.mockReturnValue(4_000);
    await runQuizEdgeWebPublisher(client, false, updated);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[1]?.headers).toMatchObject({
      'x-quiz-refresh-snapshot': '1',
    });
  });
});
