import { QuizRoomError } from './contracts';
import { computeResultShardIndex } from './result-shard';
import { manifestAttemptReaderSchema } from './schemas/manifest-attempt-reader';
import { verifyInternalCoordinatorAuth } from './ticket';

export async function readManifestAttempt(
  request: Request,
  secret: string | undefined,
  shardCount: number,
  getShard: (name: string) => {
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
