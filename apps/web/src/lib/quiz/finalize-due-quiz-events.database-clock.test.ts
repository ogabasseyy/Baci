import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  approved: vi.fn(() => false),
  deliverPush: vi.fn(),
  invalidateQuizProductCaches: vi.fn(),
  isQuizDeadlineClockHealthy: vi.fn(),
  phase: vi.fn(() => '1a'),
  resolveQuizSweepWatermarks: vi.fn(),
  rpc: vi.fn(),
  publishToEdge: vi.fn(),
  warn: vi.fn(),
}));
vi.mock('@/lib/quiz/quiz-runtime-env', () => ({
  getQuizPhaseEnv: mocks.phase,
  getQuizProductionApprovedEnv: mocks.approved,
}));
vi.mock('./is-quiz-deadline-clock-healthy', () => ({
  isQuizDeadlineClockHealthy: mocks.isQuizDeadlineClockHealthy,
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ rpc: mocks.rpc }),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: mocks.warn },
}));
vi.mock('./quiz-sweep-watermarks', () => ({
  resolveQuizSweepWatermarks: mocks.resolveQuizSweepWatermarks,
}));
vi.mock('./quiz-product-cache-invalidation', () => ({
  invalidateQuizProductCaches: mocks.invalidateQuizProductCaches,
}));

vi.mock('./deliver-quiz-go-live-push', () => ({
  deliverQuizGoLivePush: mocks.deliverPush,
  QUIZ_PUSH_BATCH_SIZE: 50,
}));

vi.mock('./run-quiz-edge-publisher', () => ({
  resetQuizEdgePublisher: vi.fn(),
  runQuizEdgePublisher: mocks.publishToEdge,
}));

import {
  finalizeDueQuizEvents,
  resetQuizSweepStateForTests,
} from './finalize-due-quiz-events';

const emptyTable = {
  status: 'empty',
  floor: '1970-01-01T00:00:00.000Z',
  boundarySnapshots: new Map(),
};

describe('finalizeDueQuizEvents with the database deadline clock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetQuizSweepStateForTests();
    mocks.phase.mockReturnValue('1a');
    mocks.approved.mockReturnValue(false);
    mocks.isQuizDeadlineClockHealthy.mockResolvedValue(true);
    mocks.resolveQuizSweepWatermarks.mockResolvedValue({
      events: emptyTable,
      reservations: emptyTable,
      awards: emptyTable,
      hasProbeFailure: false,
    });
    mocks.invalidateQuizProductCaches.mockResolvedValue(true);
    mocks.rpc.mockResolvedValue({ data: {}, error: null });
    mocks.publishToEdge.mockResolvedValue(undefined);
  });

  afterEach(() => vi.unstubAllEnvs());

  it('keeps quiz push off by default and outside the authorized VPS modes', async () => {
    vi.stubEnv('QUIZ_GO_LIVE_PUSH_ENABLED', '');
    await finalizeDueQuizEvents({ deadlineMode: 'database-clock' });
    expect(mocks.deliverPush).not.toHaveBeenCalled();

    vi.stubEnv('QUIZ_GO_LIVE_PUSH_ENABLED', 'true');
    await finalizeDueQuizEvents();
    expect(mocks.deliverPush).not.toHaveBeenCalled();
  });

  it('forwards scheduled promotion to the enabled VPS push worker', async () => {
    vi.stubEnv('QUIZ_GO_LIVE_PUSH_ENABLED', 'true');
    mocks.deliverPush.mockResolvedValue({
      claimed: 0,
      failedCompletions: 0,
      outcomes: { accepted: 0, rejected: 0, unknown: 0 },
    });
    mocks.rpc.mockImplementation(async (name) => ({
      data:
        name === 'process_due_quiz_deadlines_v2'
          ? { scheduledPromoted: 1 }
          : {},
      error: null,
    }));
    await finalizeDueQuizEvents({ deadlineMode: 'vps-failover' });
    expect(mocks.deliverPush).toHaveBeenCalledExactlyOnceWith({
      rpc: mocks.rpc,
    });
  });

  it('keeps worker maintenance and cache invalidation while the database owns deadlines', async () => {
    mocks.phase.mockReturnValue('production');
    mocks.approved.mockReturnValue(true);
    mocks.rpc
      .mockResolvedValueOnce({ data: { updated: true }, error: null })
      .mockResolvedValueOnce({
        data: { expired: 1, released: 1 },
        error: null,
      });

    const result = await finalizeDueQuizEvents({
      deadlineMode: 'database-clock',
    });

    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      'set_quiz_runtime_control_v2',
      'expire_unclaimed_ranked_quiz_awards_v2',
      'close_due_product_quiz_events',
      'finalize_due_quiz_events',
    ]);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ expired: 1, released: 1 });
    expect(mocks.invalidateQuizProductCaches).toHaveBeenCalled();
  });

  it('processes deadlines itself when the database clock is not healthy', async () => {
    mocks.isQuizDeadlineClockHealthy.mockResolvedValue(false);

    const result = await finalizeDueQuizEvents({
      deadlineMode: 'database-clock',
    });

    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      'set_quiz_runtime_control_v2',
      'process_due_quiz_deadlines_v2',
      'expire_unclaimed_ranked_quiz_awards_v2',
      'close_due_product_quiz_events',
    ]);
    expect(result.status).toBe(200);
  });

  it('processes deadlines in a recovery run without consulting clock health', async () => {
    await finalizeDueQuizEvents();

    expect(mocks.isQuizDeadlineClockHealthy).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith(
      'process_due_quiz_deadlines_v2',
      expect.anything()
    );
  });

  it('awaits authenticated publication after VPS failover handles database deadlines', async () => {
    let finishPublication = () => {};
    mocks.publishToEdge.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishPublication = resolve;
        })
    );
    const completed = vi.fn();
    const run = finalizeDueQuizEvents({ deadlineMode: 'vps-failover' }).then(
      completed
    );

    try {
      await vi.waitFor(() =>
        expect(mocks.publishToEdge).toHaveBeenCalledOnce()
      );
      expect(mocks.isQuizDeadlineClockHealthy).not.toHaveBeenCalled();
      expect(mocks.rpc).toHaveBeenCalledWith(
        'process_due_quiz_deadlines_v2',
        expect.anything()
      );
      expect(completed).not.toHaveBeenCalled();
    } finally {
      finishPublication();
      await run;
    }
    expect(completed).toHaveBeenCalledWith(
      expect.objectContaining({ status: 200 })
    );
    expect(mocks.publishToEdge).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(Boolean),
      expect.anything(),
      true
    );
  });

  it('serializes the three modes and joins only a matching in-flight sweep', async () => {
    const clockSweepRpcs = [
      'set_quiz_runtime_control_v2',
      'expire_unclaimed_ranked_quiz_awards_v2',
      'close_due_product_quiz_events',
    ];
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reportHeld = () => {};
    const held = new Promise<void>((resolve) => {
      reportHeld = resolve;
    });
    let isFirstClose = true;
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'close_due_product_quiz_events' && isFirstClose) {
        isFirstClose = false;
        reportHeld();
        await released;
      }
      return { data: {}, error: null };
    });
    const rpcNames = () => mocks.rpc.mock.calls.map(([name]) => name);

    const clockSweep = finalizeDueQuizEvents({
      deadlineMode: 'database-clock',
    });
    const duplicateClockSweep = finalizeDueQuizEvents({
      deadlineMode: 'database-clock',
    });
    const recoverySweep = finalizeDueQuizEvents();
    const failoverSweep = finalizeDueQuizEvents({
      deadlineMode: 'vps-failover',
    });
    expect(finalizeDueQuizEvents({ deadlineMode: 'vps-failover' })).toBe(
      failoverSweep
    );

    expect(duplicateClockSweep).toBe(clockSweep);
    expect(recoverySweep).not.toBe(clockSweep);
    await held;
    await new Promise((resolve) => setImmediate(resolve));
    expect(rpcNames()).toEqual(clockSweepRpcs);

    release();
    await Promise.all([clockSweep, recoverySweep, failoverSweep]);

    const recoveryRpcs = [
      'set_quiz_runtime_control_v2',
      'process_due_quiz_deadlines_v2',
      'expire_unclaimed_ranked_quiz_awards_v2',
      'close_due_product_quiz_events',
    ];
    expect(rpcNames()).toEqual([
      ...clockSweepRpcs,
      ...recoveryRpcs,
      ...recoveryRpcs,
    ]);
    expect(mocks.publishToEdge).toHaveBeenCalledTimes(2);
  });
  it('keeps the deadline tick successful when the detached Edge task rejects', async () => {
    mocks.publishToEdge.mockRejectedValueOnce(new Error('unexpected failure'));
    const result = await finalizeDueQuizEvents({
      deadlineMode: 'database-clock',
    });

    expect(result.status).toBe(200);
    expect(mocks.publishToEdge).toHaveBeenCalledOnce();
    expect(mocks.warn).toHaveBeenCalledWith({
      message: 'Quiz Edge publisher task failed',
    });
  });
});
