import type { SupabaseClient } from '@supabase/supabase-js';
import type { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import {
  extractPaystackSplitConfigSubaccount,
  getDedicatedAccounts,
} from '@/lib/paystack';
import type { PayForMePaymentContext } from './pay-for-me-context';
import {
  callDvaClaimRpc,
  dvaErrorJson,
  reserveDvaAndRespond,
} from './pay-for-me-dva-claim';

const DVA_INDETERMINATE_SETTLE_WINDOW_MS = 2 * 60 * 1000;

export async function reconcileIndeterminateDva(params: {
  supabase: Pick<SupabaseClient, 'rpc'>;
  merchantSlug: string;
  token: string;
  context: PayForMePaymentContext;
  claimId: string;
  secret: string;
  customerCode: string | null | undefined;
  payerEmail: string;
  startedAt: string | null | undefined;
}): Promise<NextResponse> {
  const code = params.customerCode?.trim();
  const startedMs = params.startedAt
    ? Date.parse(params.startedAt)
    : Number.NaN;
  const settleWindowElapsed =
    Number.isFinite(startedMs) &&
    Date.now() - startedMs >= DVA_INDETERMINATE_SETTLE_WINDOW_MS;

  if (code?.startsWith('CUS_')) {
    try {
      const accounts = await getDedicatedAccounts(code);
      if (accounts.success && Array.isArray(accounts.data)) {
        const subaccount = params.context.paystack_subaccount_code?.trim();
        const matched = accounts.data
          .filter((a) => {
            if (!a.active || !a.assigned || !a.account_number) return false;
            if ((a.currency || 'NGN').toUpperCase() !== 'NGN') return false;
            const splitSub = extractPaystackSplitConfigSubaccount(
              a.split_config
            );
            return Boolean(subaccount && splitSub === subaccount);
          })
          .sort(
            (a, b) =>
              Date.parse(b.updated_at || '') - Date.parse(a.updated_at || '')
          )[0];

        if (matched) {
          const nowMs = Date.now();
          const assignedMs =
            Number.isFinite(startedMs) && startedMs <= nowMs
              ? startedMs
              : nowMs;
          return await reserveDvaAndRespond({
            supabase: params.supabase,
            merchantSlug: params.merchantSlug,
            token: params.token,
            context: params.context,
            payerEmail: params.payerEmail,
            dvaResult: {
              account_number: matched.account_number,
              bank_name: matched.bank?.name || 'Bank',
              account_name: matched.account_name || 'Bank Account',
            },
            claimId: params.claimId,
            secret: params.secret,
            releaseOnFailure: false,
            assignedAt: new Date(assignedMs).toISOString(),
            expiresAt: new Date(assignedMs + 90 * 60 * 1000).toISOString(),
          });
        }
      }
    } catch (err) {
      logger.warn({
        message: 'Read-only Paystack DVA reconciliation failed',
        orderId: params.context.order_id,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // Once POST /dedicated_account was dispatched (customer_code persisted),
    // retain the fence on an empty list lookup until Paystack surfaces the
    // account or a merchant operator invokes resolve_indeterminate_pay_for_me_dva.
    return dvaErrorJson(
      'Your bank transfer account is still being confirmed with our payment partner. Please try again in a moment or contact the store if this persists.',
      'DVA_PROVISIONING_INDETERMINATE',
      409
    );
  }

  // Only clear automatically when customer_code was never persisted (proving
  // POST /dedicated_account was never dispatched) and the settle window passed.
  if (!code && settleWindowElapsed) {
    try {
      const { row: clearRow } = await callDvaClaimRpc({
        supabase: params.supabase,
        merchantSlug: params.merchantSlug,
        token: params.token,
        claimId: params.claimId,
        release: true,
        secret: params.secret,
        clearIndeterminate: true,
      });
      if (clearRow?.status === 'cleared') {
        return params.context.is_expired
          ? dvaErrorJson('This payment link has expired', 'LINK_EXPIRED', 410)
          : dvaErrorJson(
              'The previous bank transfer attempt did not complete. Your order has been unlocked — please try again or choose another payment method.',
              'DVA_PROVISIONING_CLEARED',
              503
            );
      }
    } catch {
      // Keep fence intact if clearing fails.
    }
  }

  return dvaErrorJson(
    'Your bank transfer account is still being confirmed with our payment partner. Please try again in a moment or contact the store if this persists.',
    'DVA_PROVISIONING_INDETERMINATE',
    409
  );
}
