import type { EmailSuppressionReason } from '@/lib/email-suppression';

export const SUPPRESSION_PRIORITY: Record<EmailSuppressionReason, number> = {
  unsubscribed: 1,
  manual: 2,
  spam_complaint: 3,
  hard_bounce: 4,
};

const EXPLICIT_ACTIVE_STATUSES = new Set([
  'active',
  'subscribed',
  'confirmed',
  'valid',
  'ok',
]);

export function classifyZohoStatus(
  rawStatus: string,
  rawBounceType = ''
): EmailSuppressionReason | 'active' {
  const status = rawStatus.trim().toLowerCase();
  const bounce = rawBounceType.trim().toLowerCase();
  const combined = `${status} ${bounce}`.trim();
  if (!combined) return 'active';

  const isSoftBounce =
    bounce.includes('soft') ||
    bounce.includes('transient') ||
    status.includes('soft bounce') ||
    status.includes('soft_bounce');

  if (
    !isSoftBounce &&
    (combined.includes('hard bounce') ||
      combined.includes('hard_bounce') ||
      combined.includes('permanent') ||
      status.includes('bounced') ||
      status.includes('bounce') ||
      combined.includes('invalid'))
  ) {
    return 'hard_bounce';
  }
  if (
    combined.includes('spam') ||
    combined.includes('complaint') ||
    combined.includes('abuse')
  ) {
    return 'spam_complaint';
  }
  if (
    combined.includes('unsubscrib') ||
    combined.includes('not subscribed') ||
    combined.includes('not_subscribed') ||
    combined.includes('non-subscribed') ||
    combined.includes('non subscribed') ||
    combined.includes('unconfirmed') ||
    combined.includes('pending') ||
    combined.includes('do not mail') ||
    combined.includes('do-not-mail') ||
    combined.includes('do not email') ||
    combined.includes('opt out') ||
    combined.includes('opt-out') ||
    combined.includes('suppressed') ||
    combined.includes('inactive') ||
    combined.includes('cleaned')
  ) {
    return 'unsubscribed';
  }

  return EXPLICIT_ACTIVE_STATUSES.has(status || combined)
    ? 'active'
    : 'unsubscribed';
}

export const STATUS_HEADERS = new Set([
  'contact_status',
  'subscription_status',
  'status',
  'mailing_list_status',
]);

export function readSuppressionReason(
  raw: string,
  row: number
): EmailSuppressionReason {
  const reason = raw.toLowerCase();
  switch (reason) {
    case 'invalid':
      return 'manual';
    case 'hard_bounce':
    case 'spam_complaint':
    case 'unsubscribed':
    case 'manual':
      return reason;
    default:
      throw new Error(`Invalid suppression reason on CSV row ${row}`);
  }
}

export function classifyStatusColumns(statuses: string[], bounce: string) {
  let reason = classifyZohoStatus(statuses[0] ?? '', bounce);
  for (const status of statuses.slice(1)) {
    const result = classifyZohoStatus(status);
    if (
      result !== 'active' &&
      (reason === 'active' ||
        SUPPRESSION_PRIORITY[result] > SUPPRESSION_PRIORITY[reason])
    ) {
      reason = result;
    }
  }
  return reason;
}
