import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { getSupabaseServiceRoleKey } from '@/env';
import { createDedicatedVirtualAccount } from '@/lib/agentic/paystack';
import { logger } from '@/lib/logger';
import { createPaystackDvaReservationProof } from '@/lib/payments/paystack-dva-reservation-proof';
import type { PayForMeInitializeInput } from '@/schemas/pay-for-me';
import {
  type PayForMePaymentContext,
  parsePayerName,
} from './pay-for-me-gateway-init';

function errorJson(error: string, code: string, status = 400) {
  return NextResponse.json({ error, code }, { status });
}

/**
 * Provisions (or reuses an existing active) Paystack Dedicated Virtual Account
 * on demand when a Pay-for-Me payer selects Bank Transfer. Uses proof-bound
 * reservation via the caller's Supabase client (never `service_role`).
 */
export async function handlePayForMeDvaInitialization(params: {
  supabase: Pick<SupabaseClient, 'rpc'>;
  merchantSlug: string;
  token: string;
  context: PayForMePaymentContext;
  input: PayForMeInitializeInput;
}): Promise<NextResponse> {
  const { supabase, merchantSlug, token, context, input } = params;

  if (context.existing_dva) {
    return NextResponse.json(
      {
        success: true,
        gateway: 'paystack',
        dva: context.existing_dva,
        amount: context.outstanding_balance,
        currency: context.currency,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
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

  const { firstName, lastName } = parsePayerName(input.payer_name);
  const dvaResult = await createDedicatedVirtualAccount(
    {
      email: input.payer_email,
      first_name: firstName,
      last_name: lastName,
      phone: input.payer_phone,
    },
    { subaccount: context.paystack_subaccount_code }
  );

  const assignedAt = new Date().toISOString();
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
    { secret: getSupabaseServiceRoleKey() }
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

  if (
    reserveError ||
    (reserveStatus !== 'inserted' && reserveStatus !== 'existing')
  ) {
    logger.warn({
      message: 'Pay for Me DVA reservation failed',
      orderId: context.order_id,
      reserveStatus,
      error: reserveError?.message,
    });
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

  return NextResponse.json(
    {
      success: true,
      gateway: 'paystack',
      dva: {
        bank_name: dvaResult.bank_name,
        account_number: dvaResult.account_number,
        account_name: dvaResult.account_name,
        expires_at: expiresAt,
      },
      amount: context.outstanding_balance,
      currency: context.currency,
    },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}
