import type { QuizEdgeCheckInSession } from './quiz-edge-session';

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
