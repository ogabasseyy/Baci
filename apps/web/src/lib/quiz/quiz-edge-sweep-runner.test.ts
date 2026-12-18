import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@/types/supabase';

const { syncShardsMock, syncSnapshotsMock } = vi.hoisted(() => ({
  syncShardsMock: vi.fn(),
  syncSnapshotsMock: vi.fn(),
}));

vi.mock('./quiz-edge-auto-publish', () => ({
  syncFinalizedEdgeQuizShards: syncShardsMock,
}));

vi.mock('./quiz-edge-events-snapshot', () => ({
  syncActiveEdgeQuizEventSnapshots: syncSnapshotsMock,
}));

import {
  resetQuizEdgeSweepStateForTests,
  runBestEffortQuizEdgeSync,
} from './quiz-edge-sweep-runner';

const fakeClient = {} as unknown as SupabaseClient<Database>;

describe('runBestEffortQuizEdgeSync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetQuizEdgeSweepStateForTests();
  });

  it('invokes both edge sync tasks with a bounded deadlineMs', async () => {
    syncShardsMock.mockResolvedValue({ published: 1, failed: 0 });
    syncSnapshotsMock.mockResolvedValue({ synced: 1, failed: 0 });

    await runBestEffortQuizEdgeSync(fakeClient, 500);

    expect(syncShardsMock).toHaveBeenCalledTimes(1);
    expect(syncSnapshotsMock).toHaveBeenCalledTimes(1);
    const [, options] = syncShardsMock.mock.calls[0] as [
      unknown,
      { deadlineMs: number },
    ];
    expect(typeof options.deadlineMs).toBe('number');
  });

  it('skips overlapping sweeps while a prior timed-out run is still settling', async () => {
    let resolveSlow: (() => void) | undefined;
    syncShardsMock.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveSlow = resolve;
        })
    );
    syncSnapshotsMock.mockResolvedValue({ synced: 0, failed: 0 });

    const keepAlive = vi.fn();
    const timedOut = await runBestEffortQuizEdgeSync(fakeClient, 10, {
      keepAlive,
    });
    const overlapping = await runBestEffortQuizEdgeSync(fakeClient, 10, {
      keepAlive,
    });
    expect(timedOut).toEqual({ pending: true });
    expect(overlapping).toEqual({ pending: true });
    expect(timedOut).not.toBe(overlapping);
    expect(keepAlive).toHaveBeenCalledTimes(2);
    const completion = keepAlive.mock.calls[0]?.[0];
    expect(completion).toBe(keepAlive.mock.calls[1]?.[0]);
    expect(syncShardsMock).toHaveBeenCalledTimes(1);

    resolveSlow?.();
    await expect(completion).resolves.toEqual({ pending: false });

    await runBestEffortQuizEdgeSync(fakeClient, 50);
    expect(syncShardsMock).toHaveBeenCalledTimes(2);
  });
  it('reports bounded or failed web sweeps as pending', async () => {
    syncShardsMock.mockResolvedValue({ pending: true });
    syncSnapshotsMock.mockRejectedValueOnce(new Error('cursor load'));
    syncSnapshotsMock.mockResolvedValue({});
    await expect(runBestEffortQuizEdgeSync(fakeClient, 500)).resolves.toEqual({
      pending: true,
    });

    syncShardsMock.mockResolvedValue({});
    await expect(runBestEffortQuizEdgeSync(fakeClient, 500)).resolves.toEqual({
      pending: false,
    });
  });

  it('keeps a database wakeup that arrives during an outstanding sweep', async () => {
    let finish: ((value: { idle: boolean }) => void) | undefined;
    syncShardsMock.mockImplementationOnce(
      () =>
        new Promise<{ idle: boolean }>((resolve) => {
          finish = resolve;
        })
    );
    syncShardsMock.mockResolvedValue({ idle: true });
    syncSnapshotsMock.mockResolvedValue({ idle: true });
    const pending = runBestEffortQuizEdgeSync(fakeClient, 500, {
      reuseSnapshots: true,
    });
    await runBestEffortQuizEdgeSync(fakeClient, 500, {
      reuseSnapshots: true,
      force: true,
    });
    expect(syncShardsMock).toHaveBeenCalledTimes(1);

    finish?.({ idle: true });
    await pending;
    await runBestEffortQuizEdgeSync(fakeClient, 500, { reuseSnapshots: true });
    expect(syncShardsMock).toHaveBeenCalledTimes(2);
    expect(syncSnapshotsMock.mock.calls[1]?.[1].snapshotCache).not.toBe(
      syncSnapshotsMock.mock.calls[0]?.[1].snapshotCache
    );
  });
});
