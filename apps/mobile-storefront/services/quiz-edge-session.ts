import { z } from 'zod';
import { quizEdgeSessionStorage } from './quiz-edge-session-storage';

export const quizEdgeCheckInResponseSchema = z.object({
  admissionId: z.string().uuid(),
  eventId: z.string().uuid(),
  merchantId: z.string().uuid(),
  roomId: z.string().min(1),
  roomIndex: z.number().int().nonnegative(),
  leaderboardUsername: z.string().min(1),
  maxAttempts: z.number().int().positive(),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
  rulesVersion: z.string().min(1),
  reused: z.boolean(),
  backendMode: z.literal('edge_rooms'),
  edgeBaseUrl: z.string().url(),
  ticket: z.string().startsWith('bqt1.'),
});

export type QuizEdgeCheckInSession = z.infer<
  typeof quizEdgeCheckInResponseSchema
> & {
  apiOrigin?: string;
  expectedUserId?: string;
};

const activeEdgeSessions = new Map<string, QuizEdgeCheckInSession>();
const activeAttemptSessions = new Map<string, QuizEdgeCheckInSession>();
function sessionKey(id: string, userId: string): string {
  return JSON.stringify([id, userId]);
}

function pickLongestLivedMerchantSession(
  merchantId: string,
  userId: string
): QuizEdgeCheckInSession | undefined {
  let best: QuizEdgeCheckInSession | undefined;
  let bestEndMs = Number.NEGATIVE_INFINITY;
  for (const s of activeEdgeSessions.values()) {
    if (s.merchantId !== merchantId || s.expectedUserId !== userId) continue;
    const endMs = Date.parse(s.endsAt);
    if (Number.isFinite(endMs) && endMs >= bestEndMs) {
      bestEndMs = endMs;
      best = s;
    }
  }
  return best;
}

export function saveQuizEdgeSession(
  eventId: string,
  session: QuizEdgeCheckInSession
): void {
  const userId = session.expectedUserId;
  if (!userId || session.eventId !== eventId) return;
  activeEdgeSessions.set(sessionKey(eventId, userId), session);
  void quizEdgeSessionStorage.write('event', eventId, session);
  const longest = pickLongestLivedMerchantSession(session.merchantId, userId);
  if (longest)
    void quizEdgeSessionStorage.write('merchant', session.merchantId, longest);
}

const QUIZ_EDGE_TICKET_END_GRACE_MS = 60_000;

function readTicketExpiresAtMs(ticket: string): number | null {
  const parts = ticket.split('.');
  if (parts.length < 3 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const decoded =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf8');
    const payload = JSON.parse(decoded) as { expiresAtMs?: unknown };
    return typeof payload.expiresAtMs === 'number' &&
      Number.isFinite(payload.expiresAtMs)
      ? payload.expiresAtMs
      : null;
  } catch {
    return null;
  }
}

function isUsableEdgeTicketSession(
  session: QuizEdgeCheckInSession,
  nowMs: number,
  merchantId?: string
): boolean {
  if (merchantId && session.merchantId !== merchantId) return false;
  if (!session.ticket) return false;
  const endsAtMs = Date.parse(session.endsAt);
  if (
    !Number.isFinite(endsAtMs) ||
    endsAtMs + QUIZ_EDGE_TICKET_END_GRACE_MS <= nowMs
  ) {
    return false;
  }
  const ticketExpMs = readTicketExpiresAtMs(session.ticket);
  if (ticketExpMs !== null && ticketExpMs <= nowMs) {
    return false;
  }
  return true;
}

export function getActiveQuizEdgeTicket(
  nowMs = Date.now(),
  merchantId?: string,
  expectedUserId?: string
): string | null {
  if (!expectedUserId) return null;
  for (const session of Array.from(activeEdgeSessions.values()).reverse()) {
    if (
      session.expectedUserId === expectedUserId &&
      isUsableEdgeTicketSession(session, nowMs, merchantId)
    ) {
      return session.ticket;
    }
  }
  return null;
}

function parseStoredEdgeSession(
  raw: string
): QuizEdgeCheckInSession | undefined {
  const rawJson = JSON.parse(raw) as Record<string, unknown>;
  const parsed = quizEdgeCheckInResponseSchema.safeParse(rawJson);
  if (!parsed.success) return undefined;
  return {
    ...parsed.data,
    apiOrigin:
      typeof rawJson.apiOrigin === 'string' ? rawJson.apiOrigin : undefined,
    edgeBaseUrl: parsed.data.edgeBaseUrl.replace(/\/$/, ''),
    expectedUserId:
      typeof rawJson.expectedUserId === 'string'
        ? rawJson.expectedUserId
        : undefined,
  };
}

export async function resolveActiveQuizEdgeTicket(
  merchantId: string | undefined,
  nowMs: number,
  expectedUserId?: string
): Promise<string | null> {
  const cached = getActiveQuizEdgeTicket(nowMs, merchantId, expectedUserId);
  if (cached || !merchantId || !expectedUserId) return cached;
  const session = await quizEdgeSessionStorage.read(
    'merchant',
    merchantId,
    expectedUserId,
    parseStoredEdgeSession,
    (stored) => isUsableEdgeTicketSession(stored, nowMs, merchantId)
  );
  if (!session) return null;
  activeEdgeSessions.set(sessionKey(session.eventId, expectedUserId), session);
  return session.ticket;
}

export async function resolveQuizEdgeSessionForEvent(
  eventId: string,
  expectedUserId?: string
): Promise<QuizEdgeCheckInSession | undefined> {
  if (!expectedUserId) return undefined;
  const key = sessionKey(eventId, expectedUserId);
  const cached = activeEdgeSessions.get(key);
  if (cached)
    return isUsableEdgeTicketSession(cached, Date.now()) ? cached : undefined;
  const session = await quizEdgeSessionStorage.read(
    'event',
    eventId,
    expectedUserId,
    parseStoredEdgeSession,
    (stored) =>
      stored.eventId === eventId &&
      isUsableEdgeTicketSession(stored, Date.now())
  );
  if (session) activeEdgeSessions.set(key, session);
  return session;
}

export function getQuizEdgeSession(
  eventId: string,
  expectedUserId?: string
): QuizEdgeCheckInSession | undefined {
  if (!expectedUserId) return undefined;
  const session = activeEdgeSessions.get(sessionKey(eventId, expectedUserId));
  return session && isUsableEdgeTicketSession(session, Date.now())
    ? session
    : undefined;
}

export function getQuizEdgeSessionForAttempt(
  attemptId: string,
  expectedUserId?: string
): QuizEdgeCheckInSession | undefined {
  if (!expectedUserId) return undefined;
  return activeAttemptSessions.get(sessionKey(attemptId, expectedUserId));
}

export async function saveQuizEdgeAttemptSession(
  attemptId: string,
  session: QuizEdgeCheckInSession
): Promise<void> {
  if (!session.expectedUserId) return;
  activeAttemptSessions.set(
    sessionKey(attemptId, session.expectedUserId),
    session
  );
  await quizEdgeSessionStorage.write('attempt', attemptId, session);
}

/** Restores an attempt ticket for the authenticated account after a restart. */
export async function resolveQuizEdgeSessionForAttempt(
  attemptId: string,
  expectedUserId?: string
): Promise<QuizEdgeCheckInSession | undefined> {
  if (!expectedUserId) return undefined;
  const key = sessionKey(attemptId, expectedUserId);
  const cached = activeAttemptSessions.get(key);
  if (cached) return cached;
  const session = await quizEdgeSessionStorage.read(
    'attempt',
    attemptId,
    expectedUserId,
    parseStoredEdgeSession,
    () => true
  );
  if (session) activeAttemptSessions.set(key, session);
  return session;
}

export function clearQuizEdgeSession(
  eventId: string,
  expectedUserId?: string
): void {
  if (!expectedUserId) return;
  const key = sessionKey(eventId, expectedUserId);
  const existing = activeEdgeSessions.get(key);
  activeEdgeSessions.delete(key);
  const matchesLegacy = (raw: string) => {
    const stored = parseStoredEdgeSession(raw);
    return (
      stored?.eventId === eventId && stored.expectedUserId === expectedUserId
    );
  };
  void quizEdgeSessionStorage.remove(
    'event',
    eventId,
    expectedUserId,
    matchesLegacy
  );
  if (existing) {
    const { merchantId } = existing;
    const candidate = pickLongestLivedMerchantSession(
      merchantId,
      expectedUserId
    );
    if (
      candidate &&
      isUsableEdgeTicketSession(candidate, Date.now(), merchantId)
    )
      void quizEdgeSessionStorage.write('merchant', merchantId, candidate);
    else
      void quizEdgeSessionStorage.remove(
        'merchant',
        merchantId,
        expectedUserId,
        matchesLegacy
      );
  }
  for (const [attemptKey, session] of activeAttemptSessions.entries()) {
    if (
      session.eventId !== eventId ||
      session.expectedUserId !== expectedUserId
    )
      continue;
    activeAttemptSessions.delete(attemptKey);
    const [attemptId] = JSON.parse(attemptKey) as [string, string];
    void quizEdgeSessionStorage.remove(
      'attempt',
      attemptId,
      expectedUserId,
      matchesLegacy
    );
  }
}
