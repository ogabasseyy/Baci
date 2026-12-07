import { PAY_FOR_ME_LINK_EXPIRY_DAYS } from '@baci/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import type { PayForMeOrderDetailsInput } from '@/schemas/pay-for-me';

export type PayForMeLinkPersistenceErrorCode =
  | 'LINK_UNAVAILABLE'
  | 'NO_AVAILABLE_RAIL'
  | 'PAYMENT_RAIL_LOCKED';

export class PayForMeLinkPersistenceError extends Error {
  readonly code: PayForMeLinkPersistenceErrorCode;

  constructor(
    message = 'Failed to persist Pay for Me payment link',
    code: PayForMeLinkPersistenceErrorCode = 'LINK_UNAVAILABLE'
  ) {
    super(message);
    this.name = 'PayForMeLinkPersistenceError';
    this.code = code;
  }
}

export interface PersistedPayForMeLink {
  token: string;
  expiresAt: string;
  requesterDisplayName: string;
  payerName: string | null;
  note: string | null;
}

/**
 * Persists (or idempotently reads back on replay) the Pay for Me link for a
 * newly created `payforme` order via the proof-bound RPC on the normal caller
 * Supabase client (never `service_role`).
 */
export async function persistPayForMeLink(params: {
  supabase: Pick<SupabaseClient, 'rpc'>;
  orderId: string;
  merchantId: string;
  trackingToken: string | null | undefined;
  effectivePaymentMethod: string;
  storedPaymentMethod?: string | null;
  details?: PayForMeOrderDetailsInput;
}): Promise<PersistedPayForMeLink | null> {
  if (params.effectivePaymentMethod !== 'payforme') {
    if (params.storedPaymentMethod?.trim().toLowerCase() === 'payforme') {
      throw new PayForMeLinkPersistenceError(
        'This order already has an active Pay for Me link. Share that link or start a fresh checkout.',
        'PAYMENT_RAIL_LOCKED'
      );
    }
    return null;
  }
  if (!params.trackingToken?.trim()) {
    throw new PayForMeLinkPersistenceError(
      'Order tracking token is unavailable for Pay for Me link creation',
      'LINK_UNAVAILABLE'
    );
  }

  let lastFailure: string | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { data, error } = await params.supabase.rpc(
        'create_storefront_pay_for_me_link',
        {
          p_order_id: params.orderId,
          p_merchant_id: params.merchantId,
          p_tracking_token: params.trackingToken,
          p_payer_name: params.details?.payer_name ?? null,
          p_payer_email: params.details?.payer_email ?? null,
          p_note: params.details?.note ?? null,
        }
      );

      if (error) {
        if (error.message?.includes('order_payment_rail_locked')) {
          throw new PayForMeLinkPersistenceError(
            error.message,
            'PAYMENT_RAIL_LOCKED'
          );
        }
        if (error.message?.includes('pay_for_me_no_available_rail')) {
          throw new PayForMeLinkPersistenceError(
            'Pay for Me is unavailable because no eligible payment method is configured for this order.',
            'NO_AVAILABLE_RAIL'
          );
        }
        lastFailure = error.message;
        logger.error({
          message: 'Failed to create Pay for Me link',
          orderId: params.orderId,
          merchantId: params.merchantId,
          attempt: attempt + 1,
          error: error.message,
        });
        continue;
      }

      if (data == null) {
        return null;
      }

      const row = Array.isArray(data) ? data[0] : data;
      if (
        !row ||
        typeof row !== 'object' ||
        typeof (row as { token?: unknown }).token !== 'string'
      ) {
        lastFailure = 'Pay for Me link RPC returned no token row';
        continue;
      }

      const typed = row as {
        token: string;
        expires_at?: unknown;
        requester_display_name?: unknown;
        payer_name?: unknown;
        note?: unknown;
      };

      return {
        token: typed.token,
        expiresAt:
          typeof typed.expires_at === 'string'
            ? typed.expires_at
            : new Date(
                Date.now() + PAY_FOR_ME_LINK_EXPIRY_DAYS * 24 * 60 * 60 * 1000
              ).toISOString(),
        requesterDisplayName:
          typeof typed.requester_display_name === 'string' &&
          typed.requester_display_name
            ? typed.requester_display_name
            : 'Someone',
        payerName:
          typeof typed.payer_name === 'string' ? typed.payer_name : null,
        note: typeof typed.note === 'string' ? typed.note : null,
      };
    } catch (error) {
      if (error instanceof PayForMeLinkPersistenceError) {
        throw error;
      }
      lastFailure = error instanceof Error ? error.message : String(error);
      logger.error({
        message: 'Unexpected error creating Pay for Me link',
        orderId: params.orderId,
        attempt: attempt + 1,
        error: lastFailure,
      });
    }
  }
  throw new PayForMeLinkPersistenceError(
    lastFailure ?? 'Failed to persist Pay for Me payment link'
  );
}
