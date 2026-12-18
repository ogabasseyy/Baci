import { expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));

import worker from './index';
import { RESULT_SHARD_RETENTION_MS } from './read-archive-result-retention';
import { signAdmissionTicket } from './ticket';

it('routes both archived reads when the exact event retained a late-close result', async () => {
  const eventId = '11111111-1111-4111-8111-111111111111';
  const ticketSecret = 'test-ticket-secret-32-chars-minimum!';
  const expiresAtMs = Date.now() - RESULT_SHARD_RETENTION_MS - 5_000;
  const ticket = await signAdmissionTicket(
    {
      eventId,
      expiresAtMs,
      roomId: 'room',
      deviceHash: 'device',
      userId: 'user',
      customerId: 'customer',
      merchantId: 'merchant',
      leaderboardUsername: 'Player',
    },
    ticketSecret
  );
  const controlFetch = vi.fn(async () =>
    Response.json({
      publishedEvents: {
        [eventId]: {
          eventStatus: 'completed',
          publicationVersion: 'a'.repeat(64),
          publishedAtMs: expiresAtMs + 60_000,
        },
      },
    })
  );
  const shardFetch = vi.fn(async (endpoint: string) =>
    Response.json({ endpoint: new URL(endpoint).pathname })
  );
  const coordinator = {
    idFromName: vi.fn((name: string) => name),
    get: () => ({ fetch: controlFetch }),
  };
  const env = {
    QUIZ_TICKET_SECRET: ticketSecret,
    EVENT_COORDINATOR: coordinator,
    RESULT_SHARD: {
      idFromName: (name: string) => name,
      get: () => ({ fetch: shardFetch }),
    },
  } as never;

  for (const [route, endpoint] of [
    ['/api/quiz/attempts/attempt/result', '/internal/result'],
    ['/api/quiz/leaderboard', '/internal/leaderboard'],
  ]) {
    const response = await worker.fetch(
      new Request(`https://worker.test${route}?eventId=${eventId}`, {
        headers: { 'X-Baci-Quiz-Ticket': ticket },
      }),
      env
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ endpoint });
  }
  expect(coordinator.idFromName.mock.calls).toEqual([[eventId], [eventId]]);
  expect(controlFetch).toHaveBeenCalledTimes(2);
  expect(shardFetch).toHaveBeenCalledTimes(2);
});
