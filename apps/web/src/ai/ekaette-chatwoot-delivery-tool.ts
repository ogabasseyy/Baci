import 'server-only';

import { tool } from 'ai';
import { z } from 'zod';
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
  onDeliveryQuote: (quote: ChatDeliveryQuote) => void;
}) {
  return tool({
    description:
      'Look up store shipping rates and configured delivery timelines for a Nigerian state (e.g. Lagos, Abuja/FCT, Rivers). Never invent a fee, carrier, or timeline if none is returned.',
    inputSchema: z.object({
      state: z
        .string()
        .trim()
        .min(2)
        .max(100)
        .describe('Nigerian destination state (e.g. "Lagos", "Abuja", "Oyo")'),
      subtotal: z
        .number()
        .nonnegative()
        .optional()
        .describe('Optional order value in store currency for tiered rates'),
    }),
    execute: async ({ state, subtotal }) => {
      if (input.currency !== 'NGN') {
        return {
          available: false,
          reason: 'merchant_currency_not_ngn',
        };
      }
      const code = resolveSubdivisionCode('NG', state);
      const subdivision = getSubdivisions('NG').find((s) => s.code === code);
      if (!subdivision) {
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
          return {
            available: false,
            state: subdivision.name,
            timelineNote: UNCONFIRMED_TIMELINE_NOTE,
            reason: 'rate_lookup_unavailable',
          };
        }
        const options: ChatDeliveryQuoteOption[] = rates.quotes
          .filter(
            (q) =>
              q.currency === 'NGN' && Number.isFinite(q.price) && q.price >= 0
          )
          .slice(0, 6)
          .map((q) => ({
            displayName: q.displayName,
            price: q.price,
            currency: 'NGN',
            ...(q.deliveryRange ? { deliveryRange: q.deliveryRange } : {}),
            ...(q.isStationPickup ? { isPickup: true } : {}),
          }));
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
