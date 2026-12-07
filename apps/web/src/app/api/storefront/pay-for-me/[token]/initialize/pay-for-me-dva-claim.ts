import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { createPayForMeDvaClaimProof } from '@/lib/payments/pay-for-me-tx-proof';
import { createPaystackDvaReservationProof } from '@/lib/payments/paystack-dva-reservation-proof';
import type { PayForMePaymentContext } from './pay-for-me-context';

export interface DvaClaimRow {
  status?: string;
  account_number?: string | null;
  bank_name?: string | null;
  account_name?: string | null;
  expires_at?: string | null;
  customer_code?: string | null;
  payer_email?: string | null;
  started_at?: string | null;
}

export function dvaErrorJson(error: string, code: string, status = 400) {
  return NextResponse.json({ error, code }, { status });
}

export function dvaSuccessJson(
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

export function isDefinitivePaystack4xx(err: unknown): boolean {
  return err instanceof Error && /Paystack API Error 4\d\d:/i.test(err.message);
}

export async function callDvaClaimRpc(params: {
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

export async function reserveDvaAndRespond(params: {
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
  assignedAt?: string;
  expiresAt?: string;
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
  const assignedAt = params.assignedAt ?? new Date().toISOString();
  const expiresAt =
    params.expiresAt ?? new Date(Date.now() + 90 * 60 * 1000).toISOString();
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
      return dvaErrorJson(
        'This order is no longer eligible for bank transfer payment.',
        'ORDER_NOT_PAYABLE',
        409
      );
    }
    const isConflict =
      reserveStatus === 'conflict' || reserveStatus === 'wallet_conflict';
    return dvaErrorJson(
      isConflict
        ? 'This bank transfer account is temporarily busy. Please choose Card payment instead.'
        : 'Unable to reserve a bank transfer account. Please try Card payment.',
      'DVA_RESERVATION_FAILED',
      isConflict ? 409 : 503
    );
  }

  if (context.is_expired && Date.parse(expiresAt) <= Date.now()) {
    return dvaErrorJson('This payment link has expired', 'LINK_EXPIRED', 410);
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
