import { z } from 'zod';
import { QuizRoomError } from './contracts';
import { computeResultShardIndex } from './result-shard';
import { verifyInternalCoordinatorAuth } from './ticket';

const readerSchema = z.object({
  eventId: z.uuid(),
  userId: z.uuid(),
  customerId: z.uuid(),
  merchantId: z.uuid(),
});

export async function readManifestLeaderboard(
  request: Request,
  coordinatorSecret: string | undefined,
  shardCount: number,
  getShard: (name: string) => {
    fetch(url: string, init: RequestInit): Promise<Response>;
  }
) {
  verifyInternalCoordinatorAuth(
    request.headers.get('Authorization'),
    coordinatorSecret
  );
  const reader = readerSchema.safeParse(await request.json().catch(() => null));
  if (!reader.success)
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'Invalid leaderboard reader',
      400
    );

  const { eventId, userId, customerId, merchantId } = reader.data;
  const index = await computeResultShardIndex(eventId, userId, shardCount);
  return getShard(`${eventId}:shard:${index}`).fetch(
    'https://shard.internal/internal/leaderboard',
    {
      method: 'POST',
      body: JSON.stringify({
        eventId,
        callerUserId: userId,
        callerCustomerId: customerId,
        callerMerchantId: merchantId,
      }),
    }
  );
}
