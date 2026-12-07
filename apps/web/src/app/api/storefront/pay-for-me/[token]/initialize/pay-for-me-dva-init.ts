import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { getSupabaseServiceRoleKey } from '@/env';
import { createDedicatedVirtualAccount } from '@/lib/agentic/paystack';
import { logger } from '@/lib/logger';
import { createPayForMeDvaClaimProof } from '@/lib/payments/pay-for-me-tx-proof';
import { createPaystackDvaReservationProof } from '@/lib/payments/paystack-dva-reservation-proof';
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
}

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

async function callDvaClaimRpc(params: {
  supabase: Pick<SupabaseClient, 'rpc'>;
  merchantSlug: string;
  token: string;
  claimId: string;
  release: boolean;
  secret: string;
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
    }
  );
  const row = (Array.isArray(data) ? data[0] : data) as DvaClaimRow | null;
  return { row, error };
}

/**
 * Provisions (or reuses an existing active) Paystack Dedicated Virtual Account
 * on demand when a Pay-for-Me payer selects Bank Transfer. Serializes
 * provisioning per order via `claim_pay_for_me_dva_provisioning` before calling
 * Paystack so concurrent requests never create duplicate live accounts.
 */
// Strictly shorter than the 90-second DB provisioning lease so an in-flight
// Paystack DVA request can never outlive its claim and overlap another caller.
const DVA_PROVISIONING_TIMEOUT_MS = 45_000;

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
      // Short lease expires automatically if release fails.
    }
  };

  let dvaResult: Awaited<ReturnType<typeof createDedicatedVirtualAccount>>;
  const provisionController = new AbortController();
  const provisionTimer = setTimeout(
    () => provisionController.abort(),
    provisionTimeoutMs
  );
  try {
    const { firstName, lastName } = parsePayerName(input.payer_name);
    dvaResult = await createDedicatedVirtualAccount(
      {
        email: input.payer_email,
        first_name: firstName,
        last_name: lastName,
        phone: input.payer_phone,
      },
      {
        subaccount: context.paystack_subaccount_code,
        signal: provisionController.signal,
      }
    );
  } catch (err) {
    // Only release immediately on a definitive provider error; if aborted due
    // to timeout, let the 90s lease expire so a concurrent caller cannot mint a
    // second live DVA while Paystack may still be committing the first one.
    if (!provisionController.signal.aborted) {
      await releaseClaim();
    }
    throw err;
  } finally {
    clearTimeout(provisionTimer);
  }

  const assignedAt = new Date().toISOString();
  // 90-minute protected multi-order matching window for matchPaystackDvaCandidates;
  // the Paystack DVA itself stays usable and locks competing rails while unpaid.
  const expiresAt = new Date(Date.now() + 90 * 60 * 1000).toISOString();
  const proof = createPaystackDvaReservationProof(
    {
      accountName: dvaResult.account_name,
      accountNumber: dvaResult.account_number,
      assignedAt,
      bankName: dvaResult.bank_name,
      customerEmail: input.payer_email,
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
      p_payer_email: input.payer_email,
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
    await releaseClaim();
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
