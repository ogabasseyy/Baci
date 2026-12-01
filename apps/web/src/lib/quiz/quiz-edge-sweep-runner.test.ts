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
});
