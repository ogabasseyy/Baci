import type { RankedAttempt } from './archive-ranking';
import { hmacSha256Base64Url } from './crypto';

import { archiveCandidateSettlementSchema } from './schemas/archive-candidate-settlement';

export async function settleArchiveCandidates(
  event: { eventId: string; expectedRoomIds: readonly string[] },
  publicationVersion: string,
  page: readonly RankedAttempt[],
  deps: {
    secret: string;
    rpc(name: string, body: Record<string, unknown>): Promise<unknown>;
  }
): Promise<{ excludedAttemptIds: string[]; awardAttemptIds: string[] | null }> {
  const candidates = page
    .slice(0, 500)
    .map(({ attemptId, customerId, score, elapsedMs, submittedAtMs }) => ({
      attemptId,
      customerId,
      score,
      elapsedMs,
      submittedAtMs,
    }));
  const signature = await hmacSha256Base64Url(
    JSON.stringify([
      event.eventId,
      publicationVersion,
      event.expectedRoomIds,
      0,
      page.length <= 500,
      candidates.map((c) => [
        c.attemptId,
        c.customerId,
        c.score,
        c.elapsedMs,
        c.submittedAtMs,
      ]),
    ]),
    deps.secret
  );
  const response = await deps.rpc('settle_quiz_edge_candidates_v3', {
    p_event_id: event.eventId,
    p_publication_version: publicationVersion,
    p_expected_room_ids: event.expectedRoomIds,
    p_cursor: 0,
    p_exhausted: page.length <= 500,
    p_candidates: candidates,
    p_candidate_signature: signature,
  });
  const parsed = archiveCandidateSettlementSchema.safeParse(response);
  if (!parsed.success) throw new Error('Invalid settlement response');

  const { committed, nextCursor, excludedAttemptIds, awardAttemptIds } =
    parsed.data;
  if (
    committed
      ? nextCursor !== null || excludedAttemptIds.length > 0
      : nextCursor !== 0 ||
        excludedAttemptIds.length === 0 ||
        awardAttemptIds.length > 0
  )
    throw new Error('Invalid candidate continuation');

  const sent = new Set(candidates.map(({ attemptId }) => attemptId));
  if ([...excludedAttemptIds, ...awardAttemptIds].some((id) => !sent.has(id)))
    throw new Error('Invalid settlement response');

  return {
    excludedAttemptIds,
    awardAttemptIds: committed ? awardAttemptIds : null,
  };
}
