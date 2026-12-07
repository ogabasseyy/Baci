import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { NextResponse } from 'next/server';
import { getSupabaseServiceRoleKey } from '@/env';
import {
  createDedicatedVirtualAccount,
  getOrCreatePaystackCustomer,
} from '@/lib/agentic/paystack';
import { logger } from '@/lib/logger';
import type { PayForMeInitializeInput } from '@/schemas/pay-for-me';
import {
  type PayForMePaymentContext,
  parsePayerName,
} from './pay-for-me-context';
import {
  callDvaClaimRpc,
  type DvaClaimRow,
  dvaErrorJson,
  dvaSuccessJson,
  isDefinitivePaystack4xx,
  reserveDvaAndRespond,
} from './pay-for-me-dva-claim';
import { reconcileIndeterminateDva } from './pay-for-me-dva-reconcile';

const DVA_PROVISIONING_TIMEOUT_MS = 45_000;

/**
 * Provisions (or reuses/reconciles) a Paystack Dedicated Virtual Account on
 * demand when a Pay-for-Me payer selects Bank Transfer. Once a provider
 * dispatch starts, the order remains fenced until either a definitive 4xx
 * rejection releases it or a read-only reconciliation recovers the DVA.
 */
export async function handlePayForMeDvaInitialization(params: {
  supabase: Pick<SupabaseClient, 'rpc'>;
  merchantSlug: string;
  token: string;
  context: PayForMePaymentContext;
  input: PayForMeInitializeInput;
  pollDelayMs?: number;
  provisionTimeoutMs?: number;
}): Promise<NextResponse> {
  const {
    supabase,
    merchantSlug,
    token,
    context,
    input,
    pollDelayMs = 600,
    provisionTimeoutMs = DVA_PROVISIONING_TIMEOUT_MS,
  } = params;

  if (context.existing_dva) {
    return dvaSuccessJson(context.existing_dva, context);
  }

  const recoveryOnly = context.is_expired;
  if (
    context.currency !== 'NGN' ||
    !context.paystack_subaccount_code ||
    (!recoveryOnly &&
      !context.has_dva_provisioning_fence &&
      (!context.paystack_enabled ||
        !context.wallet_paystack_dva_enabled ||
        context.retained_shipping_kobo > 0))
  ) {
    return recoveryOnly
      ? dvaErrorJson('This payment link has expired', 'LINK_EXPIRED', 410)
      : dvaErrorJson(
          'Bank transfer is not available for this order. Please choose card payment.',
          'DVA_UNAVAILABLE',
          400
        );
  }

  const secret = getSupabaseServiceRoleKey();
  const claimId = randomUUID();
  let claimRow: DvaClaimRow | null = null;

  for (let attempt = 0; attempt < 4; attempt++) {
    const { row, error } = await callDvaClaimRpc({
      supabase,
      merchantSlug,
      token,
      claimId,
      release: false,
      secret,
      payerEmail: input.payer_email,
    });
    if (error || !row?.status) {
      logger.warn({
        message: 'Pay for Me DVA provisioning claim failed',
        orderId: context.order_id,
        error: error?.message,
      });
      return dvaErrorJson(
        'Unable to prepare a bank transfer account right now. Please try Card payment.',
        'DVA_CLAIM_FAILED',
        503
      );
    }
    claimRow = row;
    if (row.status === 'existing' && row.account_number) {
      return dvaSuccessJson(
        {
          bank_name: row.bank_name ?? null,
          account_number: row.account_number,
          account_name: row.account_name ?? null,
          expires_at: row.expires_at ?? null,
        },
        context
      );
    }
    if (row.status === 'ineligible') {
      return recoveryOnly
        ? dvaErrorJson('This payment link has expired', 'LINK_EXPIRED', 410)
        : dvaErrorJson(
            'Bank transfer is not available for this order. Please choose card payment.',
            'DVA_UNAVAILABLE',
            400
          );
    }
    if (row.status === 'indeterminate') {
      return await reconcileIndeterminateDva({
        supabase,
        merchantSlug,
        token,
        context,
        claimId,
        secret,
        customerCode: row.customer_code,
        payerEmail: row.payer_email || input.payer_email,
        startedAt: row.started_at,
      });
    }
    if (row.status === 'claimed') {
      if (recoveryOnly) {
        try {
          await callDvaClaimRpc({
            supabase,
            merchantSlug,
            token,
            claimId,
            release: true,
            secret,
          });
        } catch {
          // Leave cleanup best-effort; never dispatch new provisioning after expiry.
        }
        return dvaErrorJson(
          'This payment link has expired',
          'LINK_EXPIRED',
          410
        );
      }
      break;
    }
    if (row.status === 'in_progress' && attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, pollDelayMs));
    }
  }

  if (claimRow?.status !== 'claimed') {
    return dvaErrorJson(
      'Bank transfer account is being prepared. Please try again in a moment.',
      'DVA_PROVISIONING_IN_PROGRESS',
      409
    );
  }

  const releaseClaim = async () => {
    try {
      await callDvaClaimRpc({
        supabase,
        merchantSlug,
        token,
        claimId,
        release: true,
        secret,
      });
    } catch {
      // Leave fence in place if release fails.
    }
  };

  const { firstName, lastName } = parsePayerName(input.payer_name);
  const payerCustomer = {
    email: input.payer_email,
    first_name: firstName,
    last_name: lastName,
    phone: input.payer_phone,
  };
  const provisionController = new AbortController();
  const provisionTimer = setTimeout(
    () => provisionController.abort(),
    provisionTimeoutMs
  );

  let customerCode: string | null = null;
  let dvaDispatched = false;
  let dvaResult: Awaited<ReturnType<typeof createDedicatedVirtualAccount>>;
  try {
    customerCode = await getOrCreatePaystackCustomer(
      payerCustomer,
      provisionController.signal
    );
    const { row: bindRow, error: bindError } = await callDvaClaimRpc({
      supabase,
      merchantSlug,
      token,
      claimId,
      release: false,
      secret,
      customerCode,
      payerEmail: input.payer_email,
    });
    if (bindError || bindRow?.status !== 'claimed') {
      throw new Error(bindError?.message || 'Failed to persist DVA customer');
    }
    dvaDispatched = true;
    dvaResult = await createDedicatedVirtualAccount(payerCustomer, {
      subaccount: context.paystack_subaccount_code,
      customerCode,
      signal: provisionController.signal,
    });
  } catch (err) {
    // Only release if POST /dedicated_account was never dispatched or Paystack
    // returned a definitive 4xx rejection. Any abort, network error, or 5xx
    // after dispatch fences the order for read-only reconciliation instead of
    // allowing a second POST /dedicated_account call.
    if (
      !provisionController.signal.aborted &&
      (!dvaDispatched || isDefinitivePaystack4xx(err))
    ) {
      await releaseClaim();
      throw err;
    }
    try {
      await callDvaClaimRpc({
        supabase,
        merchantSlug,
        token,
        claimId,
        release: false,
        secret,
        customerCode,
        payerEmail: input.payer_email,
        markIndeterminate: true,
      });
    } catch {
      // Fence stays active via dva_provisioning_started_at even if mark fails.
    }
    return dvaErrorJson(
      'Your bank transfer account is still being confirmed with our payment partner. Please try again in a moment.',
      'DVA_PROVISIONING_INDETERMINATE',
      409
    );
  } finally {
    clearTimeout(provisionTimer);
  }

  return await reserveDvaAndRespond({
    supabase,
    merchantSlug,
    token,
    context,
    payerEmail: input.payer_email,
    dvaResult,
    claimId,
    secret,
    releaseOnFailure: false,
  });
}
