import { expect, it, vi } from 'vitest';
import { readResultShardAnswerBreakdown } from './read-result-shard-answer-breakdown';
import type { ResultShardEngine } from './result-shard';

const reader = {
  attemptId: 'attempt',
  eventId: 'event',
  userId: 'player',
  customerId: 'customer',
  roomId: 'event:room-0002',
};
const query = {
  attemptId: reader.attemptId,
  expectedEventId: reader.eventId,
  callerUserId: reader.userId,
};

function setup() {
  const getEventIdForAttempt =
    vi.fn<ResultShardEngine['getEventIdForAttempt']>();
  const getAttemptResult = vi.fn<ResultShardEngine['getAttemptResult']>();
  const refreshEngine = vi.fn(async () => ({ getAttemptResult }));
  const fetch = vi.fn().mockResolvedValue(Response.json({ breakdown: [] }));
  const getRoom = vi.fn(() => ({ fetch }));
  const read = () =>
    readResultShardAnswerBreakdown(reader, {
      defaultEngine: { getEventIdForAttempt },
      refreshEngine,
      getRoom,
    });
  return {
    read,
    getEventIdForAttempt,
    getAttemptResult,
    refreshEngine,
    getRoom,
    fetch,
  };
}

it('does not refresh or read a room for an attempt outside the caller and event scope', async () => {
  const { read, getEventIdForAttempt, refreshEngine, getRoom } = setup();
  getEventIdForAttempt.mockReturnValue(null);

  expect(await (await read()).json()).toBeNull();
  expect(getEventIdForAttempt).toHaveBeenCalledWith(reader.attemptId, query);
  expect(refreshEngine).not.toHaveBeenCalled();
  expect(getRoom).not.toHaveBeenCalled();
});

it('does not fetch room answers until the scoped result is final', async () => {
  const {
    read,
    getEventIdForAttempt,
    getAttemptResult,
    refreshEngine,
    getRoom,
    fetch,
  } = setup();
  getEventIdForAttempt.mockReturnValue(reader.eventId);
  getAttemptResult.mockResolvedValue({
    attemptId: reader.attemptId,
    availability: 'pending',
    availableAt: null,
  });

  expect(await (await read()).json()).toBeNull();
  expect(refreshEngine).toHaveBeenCalledWith(reader.eventId);
  expect(getAttemptResult).toHaveBeenCalledWith(query, false);
  expect(getRoom).not.toHaveBeenCalled();

  getAttemptResult.mockResolvedValue({
    attemptId: reader.attemptId,
    availability: 'final',
    availableAt: '2026-12-11T12:00:00Z',
    score: 1,
    rank: 2,
    totalQuestions: 1,
  });
  expect(await (await read()).json()).toEqual({ breakdown: [] });
  expect(getRoom).toHaveBeenCalledWith(reader.roomId);
  expect(fetch).toHaveBeenCalledWith(
    'https://room.internal/internal/answer-breakdown',
    { method: 'POST', body: JSON.stringify(reader) }
  );
});
