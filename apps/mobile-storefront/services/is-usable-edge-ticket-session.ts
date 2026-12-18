import { decodeBase64UrlToUtf8 } from '@/lib/cart/base64url';
import type { QuizEdgeCheckInSession } from './quiz-edge-session';

const QUIZ_EDGE_TICKET_END_GRACE_MS = 60_000;

function readTicketExpiresAtMs(ticket: string): number | null {
  const parts = ticket.split('.');
  if (parts.length < 3 || !parts[1]) return null;
  try {
    const payload = JSON.parse(decodeBase64UrlToUtf8(parts[1])) as {
      expiresAtMs?: unknown;
    };
    return typeof payload.expiresAtMs === 'number' &&
      Number.isFinite(payload.expiresAtMs)
      ? payload.expiresAtMs
      : null;
  } catch {
    return null;
  }
}

export function isUsableEdgeTicketSession(
  session: Pick<QuizEdgeCheckInSession, 'endsAt' | 'merchantId' | 'ticket'>,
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
