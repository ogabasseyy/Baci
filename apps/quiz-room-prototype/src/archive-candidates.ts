import type { RankedAttempt } from './archive-ranking';
import { hmacSha256Base64Url } from './crypto';

function ids(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string'))
    throw new Error('Invalid settlement response');
  return value;
}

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
  const result = (await deps.rpc('settle_quiz_edge_candidates_v3', {
    p_event_id: event.eventId,
    p_publication_version: publicationVersion,
    p_expected_room_ids: event.expectedRoomIds,
    p_cursor: 0,
    p_exhausted: page.length <= 500,
    p_candidates: candidates,
    p_candidate_signature: signature,
  })) as {
    committed: boolean;
    excludedAttemptIds: unknown;
    nextCursor: number | null;
    awardAttemptIds: unknown;
  };
  const excludedAttemptIds = ids(result.excludedAttemptIds);
  if (result.committed === true) {
    return { excludedAttemptIds, awardAttemptIds: ids(result.awardAttemptIds) };
  }
  if (result.nextCursor !== 0 || excludedAttemptIds.length === 0)
    throw new Error('Invalid candidate continuation');
  return { excludedAttemptIds, awardAttemptIds: null };
}
