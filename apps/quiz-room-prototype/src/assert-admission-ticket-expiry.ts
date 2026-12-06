import { QuizRoomError } from './contracts';
import type { VerifyAdmissionTicketOptions } from './ticket';

export async function assertAdmissionTicketExpiry(
  { eventId, expiresAtMs }: { eventId: string; expiresAtMs: number },
  options: VerifyAdmissionTicketOptions
): Promise<void> {
  const nowMs = options.nowMs ?? Date.now();
  if (nowMs < expiresAtMs + (options.expiryGraceMs ?? 0)) return;

  const archiveDeadline =
    options.expectedEventId && options.expectedEventId !== eventId
      ? null
      : await options.readArchiveResultRetentionUntil?.(eventId);
  if (
    typeof archiveDeadline === 'number' &&
    Number.isSafeInteger(archiveDeadline) &&
    nowMs < archiveDeadline
  )
    return;

  throw new QuizRoomError(
    'QUIZ_TICKET_EXPIRED',
    'Quiz admission ticket has expired',
    401
  );
}
