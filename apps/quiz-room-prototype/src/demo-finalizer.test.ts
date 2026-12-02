import { describe, expect, it, vi } from 'vitest';
import { type DemoFinalizerEnv, reconcileDemoRound } from './demo-finalizer';

describe('reconcileDemoRound commit marker error handling', () => {
  it('aborts before markRoundReconciled when publishEventCommitMarker fails', async () => {
    const markRoundReconciled = vi.fn(async () => undefined);
    const env: DemoFinalizerEnv = {
      freezeAndSweepCoordinator: vi.fn(async () => ({
        persistedCloseAtMs: 1_000,
        allRoomsSealed: true,
      })),
      fetchRoomBundles: vi.fn(async () => [
        {
          attemptId: 'att-1',
          admissionId: 'adm-1',
          eventId: 'evt-1',
          merchantId: 'm-1',
          roomId: 'room-1',
          userId: 'u-1',
          customerId: 'c-1',
          deviceHash: 'd-1',
          leaderboardUsername: 'Ada',
          attemptNumber: 1,
          rulesVersion: 'live-v1',
          integrityTier: 'basic' as const,
          appVersion: '1.0',
          platform: 'web' as const,
          startRequestId: 'req-1',
          startedAtMs: 500,
          submittedAtMs: 900,
          closeReason: 'completed' as const,
          score: 10,
          answers: [],
          partIndex: 0,
          totalParts: 1,
          bundleChecksumSha256: 'abc',
        },
      ]),
      materializeShard: vi.fn(async () => undefined),
      publishEventCommitMarker: vi.fn(async () => {
        throw new Error('coordinator 503');
      }),
      markRoundReconciled,
    };

    await expect(
      reconcileDemoRound(
        {
          round: {
            round: 1,
            eventId: 'evt-1',
            merchantId: 'm-1',
            roomIds: ['room-1'],
            nextAssignSeq: 1,
            startsAtMs: 0,
            endsAtMs: 1_000,
            soloInstantResult: false,
            reconciledAtMs: null,
          },
          nowMs: 2_000,
        },
        env
      )
    ).rejects.toThrow('coordinator 503');
    expect(markRoundReconciled).not.toHaveBeenCalled();
  });
});
