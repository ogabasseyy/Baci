import { describe, expect, it, vi } from 'vitest';
import {
  authenticateResultShardReader,
  RESULT_READ_TICKET_GRACE_MS,
} from './result-read-auth';
import { signAdmissionTicket, signBearerJwt } from './ticket';

const TICKET_SECRET = 'test-ticket-secret-32-chars-minimum!';

describe('authenticateResultShardReader', () => {
  it('accepts a valid X-Baci-Quiz-Ticket within the 7-day post-expiry read grace window', async () => {
    const expiresAtMs = 1_760_000_000_000;
    const token = await signAdmissionTicket(
      {
        userId: 'user-1',
        customerId: 'customer-1',
        merchantId: '22222222-2222-4222-8222-222222222222',
        eventId: '11111111-1111-4111-8111-111111111111',
        roomId: 'room-0001',
        deviceHash: 'device-1',
        leaderboardUsername: 'Player1',
        expiresAtMs,
      },
      TICKET_SECRET
    );

    const request = new Request(
      'https://edge.example/api/quiz/attempts/a1/result?eventId=11111111-1111-4111-8111-111111111111',
      {
        headers: { 'X-Baci-Quiz-Ticket': token },
      }
    );

    const caller = await authenticateResultShardReader(
      request,
      { QUIZ_TICKET_SECRET: TICKET_SECRET },
      {
        expectedEventId: '11111111-1111-4111-8111-111111111111',
        nowMs: expiresAtMs + 60 * 60 * 1000,
      }
    );

    expect(caller.userId).toBe('user-1');
    expect(caller.resultRoomId).toBe('room-0001');
    expect(caller.customerId).toBe('customer-1');
    expect(caller.merchantId).toBe('22222222-2222-4222-8222-222222222222');
    expect(caller.eventId).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('rejects a ticket past the 7-day read grace window', async () => {
    const expiresAtMs = 1_760_000_000_000;
    const token = await signAdmissionTicket(
      {
        userId: 'user-1',
        customerId: 'customer-1',
        merchantId: '22222222-2222-4222-8222-222222222222',
        eventId: '11111111-1111-4111-8111-111111111111',
        roomId: 'room-0001',
        deviceHash: 'device-1',
        leaderboardUsername: 'Player1',
        expiresAtMs,
      },
      TICKET_SECRET
    );

    const request = new Request(
      'https://edge.example/api/quiz/attempts/a1/result',
      {
        headers: { 'X-Baci-Quiz-Ticket': token },
      }
    );

    await expect(
      authenticateResultShardReader(
        request,
        { QUIZ_TICKET_SECRET: TICKET_SECRET },
        { nowMs: expiresAtMs + RESULT_READ_TICKET_GRACE_MS + 1 }
      )
    ).rejects.toMatchObject({ code: 'QUIZ_TICKET_EXPIRED', status: 401 });
  });
  it('accepts a signed ticket through the exact later archived retention deadline', async () => {
    const eventId = '11111111-1111-4111-8111-111111111111';
    const expiresAtMs = 1_760_000_000_000;
    const oldDeadline = expiresAtMs + RESULT_READ_TICKET_GRACE_MS;
    const retainedUntilMs = oldDeadline + 60_000;
    const token = await signAdmissionTicket(
      {
        userId: 'user-1',
        customerId: 'customer-1',
        merchantId: 'merchant-1',
        eventId,
        roomId: 'room',
        deviceHash: 'device',
        leaderboardUsername: 'Player',
        expiresAtMs,
      },
      TICKET_SECRET
    );
    const request = new Request('https://edge.test/result', {
      headers: { 'X-Baci-Quiz-Ticket': token },
    });
    const readArchiveResultRetentionUntil = vi
      .fn()
      .mockResolvedValue(retainedUntilMs);
    const env = { QUIZ_TICKET_SECRET: TICKET_SECRET };

    await expect(
      authenticateResultShardReader(request, env, {
        expectedEventId: eventId,
        nowMs: oldDeadline + 1_000,
        readArchiveResultRetentionUntil,
      })
    ).resolves.toMatchObject({ eventId, userId: 'user-1' });
    expect(readArchiveResultRetentionUntil).toHaveBeenCalledExactlyOnceWith(
      eventId
    );
    await expect(
      authenticateResultShardReader(request, env, {
        expectedEventId: eventId,
        nowMs: retainedUntilMs,
        readArchiveResultRetentionUntil,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_TICKET_EXPIRED' });

    readArchiveResultRetentionUntil.mockClear();
    await expect(
      authenticateResultShardReader(request, env, {
        expectedEventId: '22222222-2222-4222-8222-222222222222',
        nowMs: oldDeadline + 1_000,
        readArchiveResultRetentionUntil,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_TICKET_EXPIRED' });
    expect(readArchiveResultRetentionUntil).not.toHaveBeenCalled();
  });
});

it.each([
  'eventId',
  'event_id',
])('binds a bearer %s claim without treating the bearer as a room ticket', async (field) => {
  const nowMs = 1_760_000_000_000;
  const jwt = await signBearerJwt(
    {
      sub: 'viewer',
      exp: nowMs / 1000 + 60,
      [field]: 'event-a',
    },
    TICKET_SECRET
  );
  const request = new Request(
    'https://edge.example/api/quiz/attempts/a1/result',
    {
      headers: { Authorization: `Bearer ${jwt}` },
    }
  );
  const env = { QUIZ_JWT_SECRET: TICKET_SECRET };
  const options = { nowMs, requireCustomerScope: false };
  const viewer = await authenticateResultShardReader(request, env, options);
  expect(viewer).toMatchObject({ eventId: 'event-a', userId: 'viewer' });
  expect(viewer.resultRoomId).toBeUndefined();
  await expect(
    authenticateResultShardReader(request, env, {
      ...options,
      expectedEventId: 'event-b',
    })
  ).rejects.toMatchObject({ code: 'QZ031', status: 403 });
});
