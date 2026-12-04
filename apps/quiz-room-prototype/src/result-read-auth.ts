import { z } from 'zod';
import { QuizRoomError, type QuizVerifiedBearerUser } from './contracts';
import {
  requireConfiguredSecret,
  verifyAdmissionTicket,
  verifyBearerJwt,
} from './ticket';

/**
 * Matches ResultShardDO's 7-day retention window so players who checked in
 * for an edge quiz can read their final result and published leaderboard
 * from Cloudflare using their signed check-in ticket even after the live
 * gameplay window has ended.
 */
export const RESULT_READ_TICKET_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

export interface ResultReadAuthEnv {
  QUIZ_JWT_SECRET?: string;
  QUIZ_TICKET_SECRET?: string;
}

const eventIdSchema = z.uuid();

export function parseResultEventScope(url: URL): string | undefined {
  const eventId = url.searchParams.get('eventId');
  if (eventId === null) return;
  if (!eventIdSchema.safeParse(eventId).success) {
    throw new QuizRoomError('QUIZ_INVALID_INPUT', 'Invalid eventId', 400);
  }
  return eventId;
}

/**
 * Authenticates a player read against ResultShardDO (`GET /result` or
 * `GET /leaderboard`). Accepts either:
 * 1. `X-Baci-Quiz-Ticket` signed with `QUIZ_TICKET_SECRET` (with a 7-day
 *    post-expiry grace window matching shard retention), or
 * 2. `Authorization: Bearer <jwt>` signed with `QUIZ_JWT_SECRET`.
 */
export async function authenticateResultShardReader(
  request: Request,
  env: ResultReadAuthEnv,
  options: {
    expectedEventId?: string;
    nowMs?: number;
    requireCustomerScope?: boolean;
  } = {}
): Promise<QuizVerifiedBearerUser & { resultRoomId?: string }> {
  const nowMs = options.nowMs ?? Date.now();
  const ticketHeader = request.headers.get('X-Baci-Quiz-Ticket')?.trim();
  if (ticketHeader) {
    const ticketSecret = requireConfiguredSecret(
      env.QUIZ_TICKET_SECRET,
      'QUIZ_TICKET_SECRET'
    );
    const ticket = await verifyAdmissionTicket(ticketHeader, {
      secret: ticketSecret,
      // Allow post-quiz result/leaderboard reads throughout the 7-day shard retention.
      nowMs,
      expiryGraceMs: RESULT_READ_TICKET_GRACE_MS,
      expectedEventId: options.expectedEventId,
    });
    return {
      userId: ticket.userId,
      customerId: ticket.customerId,
      merchantId: ticket.merchantId,
      eventId: ticket.eventId,
      resultRoomId: ticket.roomId,
      expiresAtMs: ticket.expiresAtMs,
    };
  }

  const jwtSecret = requireConfiguredSecret(
    env.QUIZ_JWT_SECRET,
    'QUIZ_JWT_SECRET'
  );
  const user = await verifyBearerJwt(request.headers.get('Authorization'), {
    secret: jwtSecret,
    nowMs,
  });
  if (
    options.expectedEventId &&
    user.eventId &&
    user.eventId !== options.expectedEventId
  ) {
    throw new QuizRoomError(
      'QUIZ_EVENT_MISMATCH',
      'Bearer credentials do not match event',
      403
    );
  }
  if (
    options.expectedEventId &&
    options.requireCustomerScope !== false &&
    (!user.merchantId || !user.customerId)
  ) {
    throw new QuizRoomError(
      'QUIZ_JWT_CLAIMS_MISSING',
      'Bearer JWT missing required merchantId or customerId claims',
      403
    );
  }
  return user;
}
