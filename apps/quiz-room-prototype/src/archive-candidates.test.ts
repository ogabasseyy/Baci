import { expect, it, vi } from 'vitest';
import { settleArchiveCandidates } from './archive-candidates';

const event = { eventId: 'quiz', expectedRoomIds: ['quiz:room-0000'] };
const publicationVersion = 'a'.repeat(64);

it('returns award attempts from the committed candidate page', async () => {
  const rpc = vi.fn().mockResolvedValue({
    committed: true,
    excludedAttemptIds: [],
    awardAttemptIds: ['winner'],
  });
  await expect(
    settleArchiveCandidates(event, publicationVersion, [], {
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
    p_candidates: [],
    p_candidate_signature: expect.any(String),
  });
});

it('accepts only an exclusion retry starting at cursor zero', async () => {
  const rpc = vi.fn().mockResolvedValue({
    committed: false,
    excludedAttemptIds: ['blocked'],
    nextCursor: 0,
  });
  await expect(
    settleArchiveCandidates(event, publicationVersion, [], {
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
    nextCursor: 500,
  });
  await expect(
    settleArchiveCandidates(event, publicationVersion, [], {
      rpc,
      secret: 'key',
    })
  ).rejects.toThrow('Invalid candidate continuation');
});
