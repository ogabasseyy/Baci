import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import type { PayForMeOrderDetailsInput } from '@/schemas/pay-for-me';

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
  details?: PayForMeOrderDetailsInput;
}): Promise<PersistedPayForMeLink | null> {
  if (
    params.effectivePaymentMethod !== 'payforme' ||
    !params.trackingToken?.trim()
  ) {
    return null;
  }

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
      logger.error({
        message: 'Failed to create Pay for Me link',
        orderId: params.orderId,
        merchantId: params.merchantId,
        error: error.message,
      });
      return null;
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (
      !row ||
      typeof row !== 'object' ||
      typeof (row as { token?: unknown }).token !== 'string'
    ) {
      return null;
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
          : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      requesterDisplayName:
        typeof typed.requester_display_name === 'string' &&
        typed.requester_display_name
          ? typed.requester_display_name
          : 'Someone',
      payerName: typeof typed.payer_name === 'string' ? typed.payer_name : null,
      note: typeof typed.note === 'string' ? typed.note : null,
    };
  } catch (error) {
    logger.error({
      message: 'Unexpected error creating Pay for Me link',
      orderId: params.orderId,
      error: error instanceof Error ? error.message : error,
    });
    return null;
  }
}
