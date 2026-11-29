export const HANDOVER_PUSH_BODY =
  'Your assistant passed this chat to you. Tap to reply.';

/**
 * A handover push says why when the assistant gave a merchant-facing summary
 * (a Santa wish and its price); otherwise it keeps the fixed wording.
 */
export function handoverPushBody(summary: string): string {
  return summary.trim() ? summary.trim() : HANDOVER_PUSH_BODY;
}
