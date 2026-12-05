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

    await runBestEffortQuizEdgeSync(fakeClient, 10);
    await runBestEffortQuizEdgeSync(fakeClient, 10);
    expect(syncShardsMock).toHaveBeenCalledTimes(1);

    resolveSlow?.();
    await new Promise((resolve) => setTimeout(resolve, 0));

    await runBestEffortQuizEdgeSync(fakeClient, 50);
    expect(syncShardsMock).toHaveBeenCalledTimes(2);
  });
  it('backs off only after both sweeps prove idle and wakes for database changes', async () => {
    using now = vi.spyOn(Date, 'now').mockReturnValue(100_000);
    syncShardsMock.mockResolvedValue({ idle: true });
    syncSnapshotsMock.mockResolvedValue({ idle: true });
    const run = (force = false) =>
      runBestEffortQuizEdgeSync(fakeClient, 500, {
        paceIdle: true,
        force,
      });

    await run();
    now.mockReturnValue(114_999);
    await run();
    expect(syncShardsMock).toHaveBeenCalledTimes(1);
    await run(true);
    expect(syncShardsMock).toHaveBeenCalledTimes(2);
    now.mockReturnValue(129_999);
    await run();
    expect(syncShardsMock).toHaveBeenCalledTimes(3);
    now.mockReturnValue(90_000);
    await run();
    expect(syncShardsMock).toHaveBeenCalledTimes(4);
  });

  it('keeps retrying if either sweep fails or may have work', async () => {
    syncShardsMock.mockResolvedValue({ idle: true });
    syncSnapshotsMock.mockRejectedValueOnce(new Error('cursor load'));
    syncSnapshotsMock.mockResolvedValue({});
    for (let tick = 0; tick < 3; tick += 1) {
      await runBestEffortQuizEdgeSync(fakeClient, 500, { paceIdle: true });
    }
    expect(syncSnapshotsMock).toHaveBeenCalledTimes(3);
  });
  it('keeps a database wakeup that arrives during an outstanding empty sweep', async () => {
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
      paceIdle: true,
    });
    await runBestEffortQuizEdgeSync(fakeClient, 500, {
      paceIdle: true,
      force: true,
    });
    expect(syncShardsMock).toHaveBeenCalledTimes(1);

    finish?.({ idle: true });
    await pending;
    await runBestEffortQuizEdgeSync(fakeClient, 500, { paceIdle: true });
    expect(syncShardsMock).toHaveBeenCalledTimes(2);
    expect(syncSnapshotsMock.mock.calls[1]?.[1].snapshotCache).not.toBe(
      syncSnapshotsMock.mock.calls[0]?.[1].snapshotCache
    );
  });
});
