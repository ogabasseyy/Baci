import { QuizRoomError } from './contracts';
import { computeResultShardIndex } from './result-shard';

type Lookup = (name: string) => {
  fetch(url: string, init: RequestInit): Promise<Response>;
};

export async function readManifestCancelledResult(
  reader: {
    attemptId: string;
    eventId: string;
    userId: string;
    customerId: string;
    merchantId: string;
    roomId: string;
  },
  shardCount: number,
  getShard: Lookup,
  getRoom: Lookup
): Promise<Response> {
  const { eventId, userId, customerId, merchantId, attemptId, roomId } = reader;
  const index = await computeResultShardIndex(eventId, userId, shardCount);
  const event = await getShard(`${eventId}:shard:${index}`).fetch(
    'https://shard.internal/internal/manifest-active',
    {
      method: 'POST',
      body: JSON.stringify({ eventId, userId, customerId, merchantId }),
    }
  );
  if (!event.ok) return event;
  const terminal = (await event.json()) as { availability?: string } | null;
  if (terminal?.availability !== 'cancelled')
    throw new QuizRoomError(
      'QUIZ_MANIFEST_RESULTS_PENDING',
      'Quiz result recovery is pending',
      503
    );

  const room = await getRoom(roomId).fetch(
    'https://room.internal/internal/manifest-attempt-ownership',
    {
      method: 'POST',
      body: JSON.stringify({ eventId, userId, customerId, attemptId }),
    }
  );
  if (!room.ok) return room;
  return Response.json({
    attemptId,
    availability: 'unavailable',
    reason: (await room.json()) === true ? 'event_cancelled' : 'not_found',
  });
}
