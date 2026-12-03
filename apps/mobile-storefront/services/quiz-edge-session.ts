import AsyncStorage from '@react-native-async-storage/async-storage';
import { z } from 'zod';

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
const EDGE_ATTEMPT_STORAGE_PREFIX = '@baci/quiz-edge-attempt:';
const EDGE_EVENT_STORAGE_PREFIX = '@baci/quiz-edge-event:';
const EDGE_MERCHANT_LATEST_PREFIX = '@baci/quiz-edge-merchant-latest:';

function sessionKey(eventId: string, expectedUserId?: string): string {
  return `${eventId}:${expectedUserId ?? 'anon'}`;
}

function pickLongestLivedMerchantSession(
  merchantId: string
): QuizEdgeCheckInSession | undefined {
  let best: QuizEdgeCheckInSession | undefined;
  let bestEndMs = Number.NEGATIVE_INFINITY;
  for (const s of activeEdgeSessions.values()) {
    if (s.merchantId !== merchantId) continue;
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
  const key = sessionKey(eventId, session.expectedUserId);
  activeEdgeSessions.set(key, session);
  AsyncStorage.setItem(
    `${EDGE_EVENT_STORAGE_PREFIX}${key}`,
    JSON.stringify(session)
  ).catch(() => undefined);
  const longest =
    pickLongestLivedMerchantSession(session.merchantId) ?? session;
  AsyncStorage.setItem(
    `${EDGE_MERCHANT_LATEST_PREFIX}${session.merchantId}`,
    JSON.stringify(longest)
  ).catch(() => undefined);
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
  merchantId?: string
): string | null {
  for (const session of Array.from(activeEdgeSessions.values()).reverse()) {
    if (isUsableEdgeTicketSession(session, nowMs, merchantId)) {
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
  merchantId?: string,
  nowMs = Date.now()
): Promise<string | null> {
  const cached = getActiveQuizEdgeTicket(nowMs, merchantId);
  if (cached || !merchantId) return cached;
  try {
    const raw = await AsyncStorage.getItem(
      `${EDGE_MERCHANT_LATEST_PREFIX}${merchantId}`
    );
    const session = raw ? parseStoredEdgeSession(raw) : undefined;
    if (!session) return null;
    activeEdgeSessions.set(
      sessionKey(session.eventId, session.expectedUserId),
      session
    );
    return isUsableEdgeTicketSession(session, nowMs, merchantId)
      ? session.ticket
      : null;
  } catch {
    return null;
  }
}

export async function resolveQuizEdgeSessionForEvent(
  eventId: string,
  expectedUserId?: string
): Promise<QuizEdgeCheckInSession | undefined> {
  const key = sessionKey(eventId, expectedUserId);
  const cached = activeEdgeSessions.get(key);
  if (cached) return cached;
  try {
    const raw = await AsyncStorage.getItem(
      `${EDGE_EVENT_STORAGE_PREFIX}${key}`
    );
    const session = raw ? parseStoredEdgeSession(raw) : undefined;
    if (
      !session ||
      (expectedUserId &&
        session.expectedUserId &&
        session.expectedUserId !== expectedUserId)
    ) {
      return undefined;
    }
    activeEdgeSessions.set(key, session);
    return session;
  } catch {
    return undefined;
  }
}

export function getQuizEdgeSession(
  eventId: string,
  expectedUserId?: string
): QuizEdgeCheckInSession | undefined {
  return activeEdgeSessions.get(sessionKey(eventId, expectedUserId));
}

export function getQuizEdgeSessionForAttempt(
  attemptId: string
): QuizEdgeCheckInSession | undefined {
  return activeAttemptSessions.get(attemptId);
}

export async function saveQuizEdgeAttemptSession(
  attemptId: string,
  session: QuizEdgeCheckInSession
): Promise<void> {
  activeAttemptSessions.set(attemptId, session);
  await AsyncStorage.setItem(
    `${EDGE_ATTEMPT_STORAGE_PREFIX}${attemptId}`,
    JSON.stringify(session)
  ).catch(() => undefined);
}

/**
 * Resolves an edge session for an attempt, hydrating from AsyncStorage after
 * an OS cold restart or background kill and verifying `expectedUserId` match.
 */
export async function resolveQuizEdgeSessionForAttempt(
  attemptId: string,
  expectedUserId?: string
): Promise<QuizEdgeCheckInSession | undefined> {
  const matchesUser = (s: QuizEdgeCheckInSession) =>
    !expectedUserId || !s.expectedUserId || s.expectedUserId === expectedUserId;

  const cached = activeAttemptSessions.get(attemptId);
  if (cached) return matchesUser(cached) ? cached : undefined;
  try {
    const raw = await AsyncStorage.getItem(
      `${EDGE_ATTEMPT_STORAGE_PREFIX}${attemptId}`
    );
    const session = raw ? parseStoredEdgeSession(raw) : undefined;
    if (!session || !matchesUser(session)) return undefined;
    activeAttemptSessions.set(attemptId, session);
    return session;
  } catch {
    return undefined;
  }
}

export function clearQuizEdgeSession(
  eventId: string,
  expectedUserId?: string
): void {
  const key = sessionKey(eventId, expectedUserId);
  const existing = activeEdgeSessions.get(key);
  activeEdgeSessions.delete(key);
  AsyncStorage.removeItem(`${EDGE_EVENT_STORAGE_PREFIX}${key}`).catch(
    () => undefined
  );
  if (existing) {
    const merchantKey = `${EDGE_MERCHANT_LATEST_PREFIX}${existing.merchantId}`;
    const candidate = pickLongestLivedMerchantSession(existing.merchantId);
    const replacement =
      candidate &&
      isUsableEdgeTicketSession(candidate, Date.now(), existing.merchantId)
        ? candidate
        : undefined;
    if (replacement) {
      AsyncStorage.setItem(merchantKey, JSON.stringify(replacement)).catch(
        () => undefined
      );
    } else {
      AsyncStorage.getItem(merchantKey)
        .then((raw) => {
          if (!raw) return;
          const stored = JSON.parse(raw) as {
            eventId?: string;
            expectedUserId?: string;
          };
          if (
            stored.eventId === eventId &&
            (!expectedUserId ||
              !stored.expectedUserId ||
              stored.expectedUserId === expectedUserId)
          ) {
            return AsyncStorage.removeItem(merchantKey);
          }
        })
        .catch(() => undefined);
    }
  }
  const matchesSession = (session: QuizEdgeCheckInSession): boolean =>
    session === existing ||
    (session.eventId === eventId &&
      (!expectedUserId ||
        !session.expectedUserId ||
        session.expectedUserId === expectedUserId));
  for (const [attemptId, session] of activeAttemptSessions.entries()) {
    if (matchesSession(session)) {
      activeAttemptSessions.delete(attemptId);
      AsyncStorage.removeItem(
        `${EDGE_ATTEMPT_STORAGE_PREFIX}${attemptId}`
      ).catch(() => undefined);
    }
  }
}
