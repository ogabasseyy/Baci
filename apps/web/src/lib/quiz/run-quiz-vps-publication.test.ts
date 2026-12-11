import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  QuizSweepWatermarks,
  QuizTableSweepWatermark,
} from './quiz-sweep-watermarks';
import {
  resetQuizVpsPublication,
  runQuizVpsPublication,
} from './run-quiz-vps-publication';

const { drain, publish, resetPublisher, warn } = vi.hoisted(() => ({
  drain: vi.fn(),
  publish: vi.fn(),
  resetPublisher: vi.fn(),
  warn: vi.fn(),
}));

vi.mock('./deliver-quiz-go-live-push', () => ({
  deliverQuizGoLivePush: drain,
  QUIZ_PUSH_BATCH_SIZE: 50,
}));
vi.mock('./run-quiz-edge-web-publisher', () => ({
  resetQuizEdgeWebPublisher: resetPublisher,
  runQuizEdgeWebPublisher: publish,
}));
vi.mock('@/lib/logger', () => ({ logger: { warn } }));

const client = {} as Parameters<typeof runQuizVpsPublication>[0];
const firstFloor = '2026-12-11T18:00:00.000Z';
const nextFloor = '2026-12-11T18:00:01.000Z';

function watermark(
  floor = firstFloor,
  status: QuizTableSweepWatermark['status'] = 'ok'
): QuizTableSweepWatermark {
  return { floor, status, boundarySnapshots: new Map() };
}

function run(
  events = watermark(),
  options: { force?: boolean; promoted?: boolean; wait?: boolean } = {}
) {
  const watermarks: QuizSweepWatermarks = {
    events,
    awards: watermark(),
    reservations: watermark(),
    hasProbeFailure: events.status === 'error',
  };
  return runQuizVpsPublication(client, {
    force: false,
    promoted: false,
    wait: true,
    ...options,
    watermarks,
  });
}

describe('VPS quiz publication', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetQuizVpsPublication();
    vi.stubEnv('QUIZ_GO_LIVE_PUSH_ENABLED', 'true');
    drain.mockResolvedValue({
      claimed: 0,
      failedCompletions: 0,
      outcomes: { accepted: 0, rejected: 0, unknown: 0 },
    });
    publish.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('publishes web updates without claiming pushes when delivery is off', async () => {
    vi.stubEnv('QUIZ_GO_LIVE_PUSH_ENABLED', '');
    await run(watermark(), { force: true, promoted: true });

    expect(publish).toHaveBeenCalledExactlyOnceWith(
      client,
      true,
      expect.objectContaining({ events: watermark() }),
      true
    );
    expect(drain).not.toHaveBeenCalled();
  });

  it('preserves the last good event watermark through probe failures', async () => {
    using clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    await run();
    clock.mockReturnValue(1_000);
    await run(watermark(nextFloor, 'error'));
    await run();
    expect(drain).toHaveBeenCalledTimes(1);

    await run(watermark(nextFloor));
    expect(drain).toHaveBeenCalledTimes(2);
    clock.mockReturnValue(2_000);
    await run(watermark(nextFloor));
    expect(drain).toHaveBeenCalledTimes(2);
  });

  it('wakes for a local promotion without a new event watermark', async () => {
    using clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    await run();
    clock.mockReturnValue(1_000);
    await run(watermark(), { promoted: true });

    expect(drain).toHaveBeenCalledTimes(2);
  });

  it('waits for both tasks on failover', async () => {
    const pendingPush = Promise.withResolvers<{
      claimed: number;
      failedCompletions: number;
      outcomes: { accepted: number; rejected: number; unknown: number };
    }>();
    const pendingWeb = Promise.withResolvers<void>();
    drain.mockReturnValue(pendingPush.promise);
    publish.mockReturnValue(pendingWeb.promise);
    const settled = vi.fn();
    const completion = run().then(settled);
    pendingWeb.resolve();
    await pendingWeb.promise;
    expect(settled).not.toHaveBeenCalled();

    pendingPush.resolve({
      claimed: 0,
      failedCompletions: 0,
      outcomes: { accepted: 0, rejected: 0, unknown: 0 },
    });
    await completion;
    expect(settled).toHaveBeenCalledOnce();
  });

  it('returns while background tasks are active and handles both failures', async () => {
    const pendingPush = Promise.withResolvers<never>();
    const pendingWeb = Promise.withResolvers<never>();
    drain.mockReturnValue(pendingPush.promise);
    publish.mockReturnValue(pendingWeb.promise);
    await run(watermark(), { wait: false });

    expect(publish).toHaveBeenCalledWith(
      client,
      false,
      expect.anything(),
      false
    );
    expect(drain).toHaveBeenCalledExactlyOnceWith(client);
    pendingWeb.reject(new Error('publication failed'));
    pendingPush.reject(new Error('claim failed'));
    await Promise.allSettled([pendingWeb.promise, pendingPush.promise]);
    expect(warn.mock.calls).toEqual([
      [{ message: 'Quiz Edge web publisher task failed' }],
      [{ message: 'Quiz push claim processing failed' }],
    ]);
  });
});
