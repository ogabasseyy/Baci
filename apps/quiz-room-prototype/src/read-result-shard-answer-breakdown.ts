import type { ResultShardEngine } from './result-shard';

interface BreakdownReader {
  eventId: string;
  attemptId: string;
  userId: string;
  customerId: string;
  roomId: string;
}

export async function readResultShardAnswerBreakdown(
  reader: BreakdownReader,
  {
    defaultEngine,
    refreshEngine,
    getRoom,
  }: {
    defaultEngine: Pick<ResultShardEngine, 'getEventIdForAttempt'>;
    refreshEngine: (
      eventId: string
    ) => Promise<Pick<ResultShardEngine, 'getAttemptResult'>>;
    getRoom: (name: string) => {
      fetch(url: string, init: RequestInit): Promise<Response>;
    };
  }
): Promise<Response> {
  const query = {
    attemptId: reader.attemptId,
    expectedEventId: reader.eventId,
    callerUserId: reader.userId,
  };
  const eventId = defaultEngine.getEventIdForAttempt(reader.attemptId, query);
  if (!eventId) return Response.json(null);
  const engine = await refreshEngine(eventId);
  const result = await engine.getAttemptResult(query, false);
  if (result.availability !== 'final') return Response.json(null);

  return getRoom(reader.roomId).fetch(
    'https://room.internal/internal/answer-breakdown',
    { method: 'POST', body: JSON.stringify(reader) }
  );
}
