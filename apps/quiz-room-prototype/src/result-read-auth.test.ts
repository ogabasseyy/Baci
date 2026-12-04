import { describe, expect, it } from 'vitest';
import {
  authenticateResultShardReader,
  parseResultEventScope,
  RESULT_READ_TICKET_GRACE_MS,
} from './result-read-auth';
import { signAdmissionTicket } from './ticket';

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
        expectedEventId: parseResultEventScope(new URL(request.url)),
        nowMs: expiresAtMs + 60 * 60 * 1000,
      }
    );

    expect(caller.userId).toBe('user-1');
    expect(caller.resultRoomId).toBe('room-0001');
    expect(caller.customerId).toBe('customer-1');
    expect(caller.merchantId).toBe('22222222-2222-4222-8222-222222222222');
    expect(caller.eventId).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('handles omitted result event scope and rejects malformed query values', () => {
    const result = 'https://edge.example/api/quiz/attempts/a1/result';
    expect(parseResultEventScope(new URL(result))).toBeUndefined();
    expect(() =>
      parseResultEventScope(new URL(`${result}?eventId=invalid`))
    ).toThrow('Invalid eventId');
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
});
