import type { ConversionEvent } from '@/lib/analytics/ad-platform-conversion-event';
import { chatgptCustomerMatch } from './customer-match';
import { toChatgptMinorUnits } from './minor-units';

export { toChatgptMinorUnits } from './minor-units';

export interface ChatgptPaidEvent {
  id: string;
  type: 'order_created';
  timestamp_ms: number;
  source_url: string;
  action_source: 'web';
  oppref?: string;
  opt_out: true;
  user: ReturnType<typeof chatgptCustomerMatch>;
  data: {
    type: 'contents';
    amount: number;
    currency: string;
    contents?: Array<{
      id: string;
      quantity: number;
      amount?: number;
      currency: string;
    }>;
  };
}

export type ChatgptSubmissionEvent = Omit<ChatgptPaidEvent, 'type' | 'data'> & {
  type: 'custom';
  custom_event_name: 'checkout_submitted';
  data: { type: 'custom' };
};

function orderContext(event: ConversionEvent, sourceUrl: string) {
  if (
    event.source !== 'server' ||
    event.user_data.measurement_consent !== true ||
    event.user_data.analytics_consent === false
  )
    return null;
  const origin = new URL(sourceUrl);
  if (origin.protocol !== 'https:' || origin.username || origin.password)
    throw new Error('invalid_chatgpt_source');
  const timestamp = Date.parse(event.occurred_at ?? '');
  if (!Number.isFinite(timestamp) || !event.event_id.trim())
    throw new Error('invalid_chatgpt_event_identity');

  return {
    id: event.event_id,
    timestamp_ms: timestamp,
    source_url: origin.origin,
    action_source: 'web' as const,
    opt_out: true as const,
    ...(event.user_data.oppref ? { oppref: event.user_data.oppref } : {}),
    user: chatgptCustomerMatch(event.user_data, event.limited_data_use),
  };
}

// A submitted checkout can be awaiting payment. Never report revenue for it.
export function buildChatgptSubmissionEvent(
  event: ConversionEvent,
  sourceUrl: string
): ChatgptSubmissionEvent | null {
  if (event.event_type !== 'place_order') return null;
  const context = orderContext(event, sourceUrl);
  return context
    ? {
        ...context,
        type: 'custom',
        custom_event_name: 'checkout_submitted',
        data: { type: 'custom' },
      }
    : null;
}

export function buildChatgptPaidEvent(
  event: ConversionEvent,
  sourceUrl: string
): ChatgptPaidEvent | null {
  if (event.event_type !== 'purchase') return null;
  const context = orderContext(event, sourceUrl);
  if (!context) return null;
  const currency = event.custom_data.currency?.trim().toUpperCase() ?? '';
  const value = event.custom_data.value;
  if (typeof value !== 'number') throw new Error('invalid_chatgpt_amount');
  return {
    ...context,
    type: 'order_created',
    data: {
      type: 'contents',
      amount: toChatgptMinorUnits(value, currency),
      currency,
      contents: event.custom_data.contents?.map((item) => {
        if (!Number.isSafeInteger(item.quantity) || item.quantity < 1)
          throw new Error('invalid_chatgpt_quantity');
        return {
          id: item.id,
          quantity: item.quantity,
          currency,
          ...(item.price === undefined
            ? {}
            : { amount: toChatgptMinorUnits(item.price, currency) }),
        };
      }),
    },
  };
}
