import { expect, it, vi } from 'vitest';
import { settleArchiveCandidates } from './archive-candidates';
import type { RankedAttempt } from './archive-ranking';

const event = { eventId: 'quiz', expectedRoomIds: ['quiz:room-0000'] };
const publicationVersion = 'a'.repeat(64);

function candidate(attemptId: string): RankedAttempt {
  return {
    attemptId,
    customerId: 'customer',
    userId: 'user',
    merchantId: 'merchant',
    leaderboardUsername: 'Player',
    status: 'submitted',
    score: 1,
    rank: 1,
    elapsedMs: 1,
    submittedAtMs: 1,
    blocked: false,
    deleted: false,
    totalQuestions: 1,
  };
}

it('returns award attempts from the committed candidate page', async () => {
  const rpc = vi.fn().mockResolvedValue({
    committed: true,
    nextCursor: null,
    excludedAttemptIds: [],
    awardAttemptIds: ['winner'],
  });
  await expect(
    settleArchiveCandidates(event, publicationVersion, [candidate('winner')], {
      rpc,
      secret: 'key',
    })
  ).resolves.toEqual({ excludedAttemptIds: [], awardAttemptIds: ['winner'] });
  expect(rpc).toHaveBeenCalledWith('settle_quiz_edge_candidates_v3', {
    p_event_id: event.eventId,
    p_publication_version: publicationVersion,
    p_expected_room_ids: event.expectedRoomIds,
    p_cursor: 0,
    p_exhausted: true,
    p_candidates: [
      {
        attemptId: 'winner',
        customerId: 'customer',
        score: 1,
        elapsedMs: 1,
        submittedAtMs: 1,
      },
    ],
    p_candidate_signature: expect.any(String),
  });
});

it('accepts only an exclusion retry starting at cursor zero', async () => {
  const rpc = vi.fn().mockResolvedValue({
    committed: false,
    excludedAttemptIds: ['blocked'],
    awardAttemptIds: [],
    nextCursor: 0,
  });
  await expect(
    settleArchiveCandidates(event, publicationVersion, [candidate('blocked')], {
      rpc,
      secret: 'key',
    })
  ).resolves.toEqual({
    excludedAttemptIds: ['blocked'],
    awardAttemptIds: null,
  });
  rpc.mockResolvedValue({
    committed: false,
    excludedAttemptIds: ['blocked'],
    awardAttemptIds: [],
    nextCursor: 500,
  });
  await expect(
    settleArchiveCandidates(event, publicationVersion, [candidate('blocked')], {
      rpc,
      secret: 'key',
    })
  ).rejects.toThrow('Invalid candidate continuation');
});

it('rejects exclusions or awards outside the signed candidate page', async () => {
  const rpc = vi.fn().mockResolvedValue({
    committed: false,
    nextCursor: 0,
    excludedAttemptIds: ['different-attempt'],
    awardAttemptIds: [],
  });
  await expect(
    settleArchiveCandidates(event, publicationVersion, [candidate('blocked')], {
      rpc,
      secret: 'key',
    })
  ).rejects.toThrow('Invalid settlement response');
  rpc.mockResolvedValue({
    committed: true,
    nextCursor: null,
    excludedAttemptIds: [],
    awardAttemptIds: ['different-attempt'],
  });
  await expect(
    settleArchiveCandidates(event, publicationVersion, [candidate('winner')], {
      rpc,
      secret: 'key',
    })
  ).rejects.toThrow('Invalid settlement response');
});

it('fails closed when the origin omits the commit decision', async () => {
  const rpc = vi.fn().mockResolvedValue({
    excludedAttemptIds: ['blocked'],
    awardAttemptIds: [],
    nextCursor: 0,
  });
  await expect(
    settleArchiveCandidates(event, publicationVersion, [candidate('blocked')], {
      rpc,
      secret: 'key',
    })
  ).rejects.toThrow('Invalid settlement response');
});
