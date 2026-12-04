import { expect, it, vi } from 'vitest';
import { readManifestCancelledResult } from './manifest-cancelled-result';

const reader = {
  attemptId: 'attempt',
  eventId: 'event',
  userId: 'user',
  customerId: 'customer',
  merchantId: 'merchant',
  roomId: 'event:room-0000',
};

it.each([
  [true, 'event_cancelled'],
  [false, 'not_found'],
])('requires persisted attempt ownership before mapping a committed cancellation (owned=%s)', async (owned, reason) => {
  const shard = vi.fn(() => ({
    fetch: async () => Response.json({ availability: 'cancelled' }),
  }));
  const fetch = vi.fn(async () => Response.json(owned));
  const room = vi.fn(() => ({ fetch }));
  const response = await readManifestCancelledResult(reader, 1, shard, room);

  expect(shard).toHaveBeenCalledWith('event:shard:0');
  expect(room).toHaveBeenCalledWith(reader.roomId);
  expect(fetch).toHaveBeenCalledWith(
    'https://room.internal/internal/manifest-attempt-ownership',
    {
      method: 'POST',
      body: JSON.stringify({
        eventId: reader.eventId,
        userId: reader.userId,
        customerId: reader.customerId,
        attemptId: reader.attemptId,
      }),
    }
  );
  expect(await response.json()).toEqual({
    attemptId: reader.attemptId,
    availability: 'unavailable',
    reason,
  });
});

it('serves a retry before cancellation is committed and skips the room', async () => {
  const shard = () => ({
    fetch: async () => new Response(null, { status: 503 }),
  });
  const room = vi.fn();
  const response = await readManifestCancelledResult(reader, 1, shard, room);
  expect(response.status).toBe(503);
  expect(room).not.toHaveBeenCalled();
});
