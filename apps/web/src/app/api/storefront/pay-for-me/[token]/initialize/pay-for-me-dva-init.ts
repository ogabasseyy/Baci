import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { getSupabaseServiceRoleKey } from '@/env';
import {
  createDedicatedVirtualAccount,
  getOrCreatePaystackCustomer,
} from '@/lib/agentic/paystack';
import { logger } from '@/lib/logger';
import { createPayForMeDvaClaimProof } from '@/lib/payments/pay-for-me-tx-proof';
import { createPaystackDvaReservationProof } from '@/lib/payments/paystack-dva-reservation-proof';
import {
  extractPaystackSplitConfigSubaccount,
  getDedicatedAccounts,
} from '@/lib/paystack';
import type { PayForMeInitializeInput } from '@/schemas/pay-for-me';
import {
  type PayForMePaymentContext,
  parsePayerName,
} from './pay-for-me-gateway-init';

interface DvaClaimRow {
  status?: string;
  account_number?: string | null;
  bank_name?: string | null;
  account_name?: string | null;
  expires_at?: string | null;
  customer_code?: string | null;
  payer_email?: string | null;
  started_at?: string | null;
}

const DVA_PROVISIONING_TIMEOUT_MS = 45_000;
const DVA_INDETERMINATE_SETTLE_WINDOW_MS = 2 * 60 * 1000;

function errorJson(error: string, code: string, status = 400) {
  return NextResponse.json({ error, code }, { status });
}

function dvaSuccessJson(
  dva: NonNullable<PayForMePaymentContext['existing_dva']>,
  context: PayForMePaymentContext
) {
  return NextResponse.json(
    {
      success: true,
      gateway: 'paystack',
      dva,
      amount: context.outstanding_balance,
      currency: context.currency,
    },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}

function isDefinitivePaystack4xx(err: unknown): boolean {
  return err instanceof Error && /Paystack API Error 4\d\d:/i.test(err.message);
}

async function callDvaClaimRpc(params: {
  supabase: Pick<SupabaseClient, 'rpc'>;
  merchantSlug: string;
  token: string;
  claimId: string;
  release: boolean;
  secret: string;
  customerCode?: string | null;
  payerEmail?: string | null;
  markIndeterminate?: boolean;
  clearIndeterminate?: boolean;
}): Promise<{ row: DvaClaimRow | null; error: { message?: string } | null }> {
  const proof = createPayForMeDvaClaimProof(
    {
      token: params.token,
      claimId: params.claimId,
      release: params.release,
    },
    { secret: params.secret }
  );
  const { data, error } = await params.supabase.rpc(
    'claim_pay_for_me_dva_provisioning',
    {
      p_merchant_slug: params.merchantSlug,
      p_token: params.token,
      p_claim_id: params.claimId,
      p_release: params.release,
      p_proof: proof,
      ...(params.customerCode !== undefined
        ? { p_customer_code: params.customerCode }
        : {}),
      ...(params.payerEmail !== undefined
        ? { p_payer_email: params.payerEmail }
        : {}),
      ...(params.markIndeterminate ? { p_mark_indeterminate: true } : {}),
      ...(params.clearIndeterminate ? { p_clear_indeterminate: true } : {}),
    }
  );
  const row = (Array.isArray(data) ? data[0] : data) as DvaClaimRow | null;
  return { row, error };
}

async function reserveDvaAndRespond(params: {
  supabase: Pick<SupabaseClient, 'rpc'>;
  merchantSlug: string;
  token: string;
  context: PayForMePaymentContext;
  payerEmail: string;
  dvaResult: {
    account_number: string;
    bank_name: string;
    account_name: string;
  };
  claimId: string;
  secret: string;
  releaseOnFailure: boolean;
}): Promise<NextResponse> {
  const {
    supabase,
    merchantSlug,
    token,
    context,
    payerEmail,
    dvaResult,
    claimId,
    secret,
    releaseOnFailure,
  } = params;
  const assignedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 90 * 60 * 1000).toISOString();
  const proof = createPaystackDvaReservationProof(
    {
      accountName: dvaResult.account_name,
      accountNumber: dvaResult.account_number,
      assignedAt,
      bankName: dvaResult.bank_name,
      customerEmail: payerEmail,
      expiresAt,
      orderId: context.order_id,
    },
    { secret }
  );

  const { data: reserveStatus, error: reserveError } = await supabase.rpc(
    'reserve_pay_for_me_paystack_dva',
    {
      p_merchant_slug: merchantSlug,
      p_token: token,
      p_payer_email: payerEmail,
      p_account_number: dvaResult.account_number,
      p_bank_name: dvaResult.bank_name,
      p_account_name: dvaResult.account_name,
      p_assigned_at: assignedAt,
      p_expires_at: expiresAt,
      p_provisioning_proof: proof,
    }
  );

  if (!reserveError && reserveStatus === 'existing_other') {
    const { row } = await callDvaClaimRpc({
      supabase,
      merchantSlug,
      token,
      claimId,
      release: false,
      secret,
    });
    if (row?.status === 'existing' && row.account_number) {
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
  }

  if (
    reserveError ||
    (reserveStatus !== 'inserted' && reserveStatus !== 'existing')
  ) {
    if (releaseOnFailure) {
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
    }
    logger.warn({
      message: 'Pay for Me DVA reservation failed',
      orderId: context.order_id,
      reserveStatus,
      error: reserveError?.message,
    });
    if (reserveStatus === 'ineligible') {
      return errorJson(
        'This order is no longer eligible for bank transfer payment.',
        'ORDER_NOT_PAYABLE',
        409
      );
    }
    const isConflict =
      reserveStatus === 'conflict' || reserveStatus === 'wallet_conflict';
    return errorJson(
      isConflict
        ? 'This bank transfer account is temporarily busy. Please choose Card payment instead.'
        : 'Unable to reserve a bank transfer account. Please try Card payment.',
      'DVA_RESERVATION_FAILED',
      isConflict ? 409 : 503
    );
  }

  return dvaSuccessJson(
    {
      bank_name: dvaResult.bank_name,
      account_number: dvaResult.account_number,
      account_name: dvaResult.account_name,
      expires_at: expiresAt,
    },
    context
  );
}

async function reconcileIndeterminateDva(params: {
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
    return errorJson(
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
        return errorJson(
          'The previous bank transfer attempt did not complete. Your order has been unlocked — please try again or choose another payment method.',
          'DVA_PROVISIONING_CLEARED',
          503
        );
      }
    } catch {
      // Keep fence intact if clearing fails.
    }
  }

  return errorJson(
    'Your bank transfer account is still being confirmed with our payment partner. Please try again in a moment or contact the store if this persists.',
    'DVA_PROVISIONING_INDETERMINATE',
    409
  );
}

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

  if (
    context.currency !== 'NGN' ||
    !context.paystack_enabled ||
    !context.wallet_paystack_dva_enabled ||
    !context.paystack_subaccount_code ||
    context.retained_shipping_kobo > 0
  ) {
    return errorJson(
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
      return errorJson(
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
      return errorJson(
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
      break;
    }
    if (row.status === 'in_progress' && attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, pollDelayMs));
    }
  }

  if (claimRow?.status !== 'claimed') {
    return errorJson(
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
    const { error: bindError } = await callDvaClaimRpc({
      supabase,
      merchantSlug,
      token,
      claimId,
      release: false,
      secret,
      customerCode,
      payerEmail: input.payer_email,
    });
    if (bindError) {
      throw new Error(bindError.message || 'Failed to persist DVA customer');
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
    return errorJson(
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
