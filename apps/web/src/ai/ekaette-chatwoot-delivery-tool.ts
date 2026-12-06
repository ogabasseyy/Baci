import 'server-only';

import { tool } from 'ai';
import { withLookupDeadline } from '@/ai/chat-auto-reply-shopping';
import { loadPublicMerchantRates } from '@/app/api/shipping/quotes/load-public-merchant-rates';
import {
  getSubdivisions,
  resolveSubdivisionCode,
} from '@/lib/shipping/merchant-rates/subdivisions';
import type {
  ChatDeliveryQuote,
  ChatDeliveryQuoteOption,
} from '@/schemas/chat-auto-reply';
import { getDeliveryEstimateToolInputSchema } from '@/schemas/ekaette-chatwoot-tools';

const DELIVERY_LOOKUP_BUDGET_MS = 4_000;
const UNCONFIRMED_TIMELINE_NOTE =
  'Delivery timeline will be confirmed at checkout.';

function buildTimelineNote(
  stateName: string,
  options: readonly ChatDeliveryQuoteOption[]
): string {
  const ranges = [
    ...new Set(
      options
        .filter((option) => !option.isPickup)
        .map((option) => option.deliveryRange?.trim())
        .filter((range): range is string => Boolean(range))
    ),
  ];
  if (ranges.length === 0) {
    return UNCONFIRMED_TIMELINE_NOTE;
  }
  return `Estimated delivery to ${stateName}: ${ranges.slice(0, 3).join(' / ')}. Exact timeline confirmed at checkout.`.slice(
    0,
    240
  );
}

export function createDeliveryEstimateTool(input: {
  merchantId: string;
  currency: string;
  onDeliveryQuote: (quote: ChatDeliveryQuote | undefined) => void;
}) {
  return tool({
    description:
      'Look up store shipping rates and configured delivery timelines for a Nigerian state (e.g. Lagos, Abuja/FCT, Rivers). Never invent a fee, carrier, or timeline if none is returned.',
    inputSchema: getDeliveryEstimateToolInputSchema,
    strict: false,
    execute: async ({ state, subtotal }) => {
      if (input.currency !== 'NGN') {
        input.onDeliveryQuote(undefined);
        return {
          available: false,
          reason: 'merchant_currency_not_ngn',
        };
      }
      const code = resolveSubdivisionCode('NG', state);
      const subdivision = getSubdivisions('NG').find((s) => s.code === code);
      if (!subdivision) {
        input.onDeliveryQuote(undefined);
        return {
          available: false,
          reason: 'unknown_nigerian_state',
          timelineNote: UNCONFIRMED_TIMELINE_NOTE,
        };
      }
      try {
        const rates = await withLookupDeadline(
          loadPublicMerchantRates(input.merchantId, {
            receiverCountryCode: 'NG',
            receiverState: subdivision.name,
            merchantCurrency: input.currency,
            ...(subtotal !== undefined ? { cartSubtotal: subtotal } : {}),
          }),
          DELIVERY_LOOKUP_BUDGET_MS
        );
        if (rates.loadFailed) {
          input.onDeliveryQuote(undefined);
          return {
            available: false,
            state: subdivision.name,
            timelineNote: UNCONFIRMED_TIMELINE_NOTE,
            reason: 'rate_lookup_unavailable',
          };
        }
        const options: ChatDeliveryQuoteOption[] = rates.quotes
          .flatMap((q) => {
            const displayName = q.displayName.trim().slice(0, 120);
            if (
              !displayName ||
              q.currency !== 'NGN' ||
              !Number.isFinite(q.price) ||
              q.price < 0
            ) {
              return [];
            }
            const deliveryRange = q.deliveryRange?.trim().slice(0, 80);
            return [
              {
                displayName,
                price: q.price,
                currency: 'NGN',
                ...(deliveryRange ? { deliveryRange } : {}),
                ...(q.isStationPickup ? { isPickup: true } : {}),
              },
            ];
          })
          .slice(0, 6);
        if (options.length === 0) {
          input.onDeliveryQuote(undefined);
          return {
            available: false,
            state: subdivision.name,
            timelineNote: UNCONFIRMED_TIMELINE_NOTE,
            reason: 'no_shipping_options',
          };
        }
        const timelineNote = buildTimelineNote(subdivision.name, options);
        const quote: ChatDeliveryQuote = {
          state: subdivision.name,
          currency: 'NGN',
          options,
          timelineNote,
        };
        input.onDeliveryQuote(quote);
        return {
          available: true,
          ...quote,
        };
      } catch {
        input.onDeliveryQuote(undefined);
        return {
          available: false,
          state: subdivision.name,
          timelineNote: UNCONFIRMED_TIMELINE_NOTE,
          reason: 'rate_lookup_unavailable',
        };
      }
    },
  });
}
