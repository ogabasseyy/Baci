import { QuizRoomError } from './contracts';
import { readManifestCancelledResult } from './manifest-cancelled-result';
import { computeResultShardIndex } from './result-shard';
import { manifestAttemptReaderSchema } from './schemas/manifest-attempt-reader';
import { verifyInternalCoordinatorAuth } from './ticket';

export async function readManifestAttempt(
  request: Request,
  secret: string | undefined,
  shardCount: number,
  getShard: (name: string) => {
    fetch(url: string, init: RequestInit): Promise<Response>;
  },
  getRoom?: (name: string) => {
    fetch(url: string, init: RequestInit): Promise<Response>;
  }
) {
  verifyInternalCoordinatorAuth(request.headers.get('Authorization'), secret);
  const reader = manifestAttemptReaderSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!reader.success)
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'Invalid manifest attempt reader',
      400
    );

  const { data } = reader;
  if (data.kind === 'cancelled-result') {
    if (!getRoom)
      throw new QuizRoomError(
        'QUIZ_MANIFEST_RESULTS_PENDING',
        'Quiz result recovery is pending',
        503
      );
    return readManifestCancelledResult(data, shardCount, getShard, getRoom);
  }
  if (data.kind === 'answer-breakdown') {
    const index = await computeResultShardIndex(
      data.attemptId,
      data.userId,
      shardCount
    );
    return getShard(`attempt-shard:${index}`).fetch(
      'https://shard.internal/internal/answer-breakdown',
      { method: 'POST', body: JSON.stringify(data) }
    );
  }
  const active = data.kind === 'active';
  const index = await computeResultShardIndex(
    active ? data.eventId : data.attemptId,
    data.userId,
    shardCount
  );
  const shard = getShard(
    active ? `${data.eventId}:shard:${index}` : `attempt-shard:${index}`
  );
  return shard.fetch(
    `https://shard.internal/internal/${active ? 'manifest-active' : 'result'}`,
    {
      method: 'POST',
      body: JSON.stringify(
        active
          ? data
          : {
              attemptId: data.attemptId,
              callerUserId: data.userId,
              manifestFallback: true,
              ...(data.kind === 'result-scoped'
                ? { expectedEventId: data.eventId }
                : {}),
            }
      ),
    }
  );
}
