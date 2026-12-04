import type { SupabaseClient } from '@supabase/supabase-js';
import { type NextRequest, NextResponse } from 'next/server';
import { getSavingsIdentifierParams } from '@/app/api/storefront/customer/savings/shared';
import { authenticateApiRequest } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import { resolveWalletTopUpMerchant } from '@/lib/resolve-wallet-top-up-merchant';
import { sanitizeText } from '@/lib/sanitize-core';
import { customerSavingsGoalsQuerySchema } from '@/schemas/customer-savings';
import { santaSavingsLetterSchema } from '@/schemas/santa-savings';

const headers = { 'Cache-Control': 'no-store' };
const invalidLetterCode = 'SANTA_INVALID_LETTER';
const invalidLetterMessage = 'Enter a valid Santa letter.';
const conflicts: Record<string, string> = {
  SANTA_CAMPAIGN_CLOSED: 'The Santa Savings Challenge is closed.',
  SANTA_GOAL_CHANGED:
    'This device plan is no longer eligible for its Santa letter.',
  SANTA_GOAL_REQUIRED: 'Create a Santa challenge plan first.',
  SANTA_TARGET_NOT_REACHED: 'Reach your savings target to send your letter.',
  SANTA_GOOD_DEED_REQUIRED: 'Tell Santa one good thing you did this year.',
  SANTA_LETTER_ALREADY_SUBMITTED: 'A different letter is already on file.',
};

function failure(status: number, error: string, code?: string) {
  return NextResponse.json(
    { error, ...(code ? { code } : {}) },
    { headers, status }
  );
}

async function authenticateCustomer(request: NextRequest) {
  const auth = await authenticateApiRequest(request);
  return auth.error || !auth.user ? null : auth.supabase;
}

async function resolveMerchant(request: NextRequest, supabase: SupabaseClient) {
  const parsed = customerSavingsGoalsQuerySchema.safeParse(
    getSavingsIdentifierParams(request.nextUrl.searchParams)
  );
  if (!parsed.success) return { response: failure(400, 'Invalid storefront.') };
  const merchant = await resolveWalletTopUpMerchant<{ id: string }>(
    supabase,
    parsed.data,
    'id'
  );
  if (!merchant) return { response: failure(404, 'Storefront not found.') };
  return { merchantId: merchant.id };
}

function rpcFailure(error: { message: string; code?: string }) {
  if (error.code === '42501')
    return failure(403, 'This challenge is unavailable.');
  if (error.message === invalidLetterCode)
    return failure(400, invalidLetterMessage, invalidLetterCode);
  if (Object.hasOwn(conflicts, error.message)) {
    return failure(409, conflicts[error.message], error.message);
  }
  return failure(500, 'Santa Savings is temporarily unavailable.');
}

async function readCampaign(supabase: SupabaseClient, merchantId: string) {
  const { data, error } = await supabase.rpc('get_santa_savings_campaign', {
    p_merchant_id: merchantId,
  });
  return error ? rpcFailure(error) : NextResponse.json(data, { headers });
}

export async function GET(request: NextRequest) {
  try {
    const supabase = await authenticateCustomer(request);
    if (!supabase)
      return failure(401, 'Sign in to open the Santa Savings Challenge.');
    const context = await resolveMerchant(request, supabase);
    if (context.response) return context.response;
    return await readCampaign(supabase, context.merchantId);
  } catch {
    return failure(500, 'Santa Savings is temporarily unavailable.');
  }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await authenticateCustomer(request);
    if (!supabase)
      return failure(401, 'Sign in to open the Santa Savings Challenge.');
    const csrf = await checkCsrfProtection(request);
    if (!csrf.valid)
      return csrf.response ?? failure(403, 'Request could not be verified.');

    const parsed = santaSavingsLetterSchema.safeParse(
      await request.json().catch(() => null)
    );
    if (!parsed.success)
      return failure(400, invalidLetterMessage, invalidLetterCode);
    const letter = sanitizeText(parsed.data.letter, 1500).trim();
    const goodDeed = sanitizeText(parsed.data.goodDeed ?? '', 1000).trim();
    if (!letter) return failure(400, invalidLetterMessage, invalidLetterCode);
    const context = await resolveMerchant(request, supabase);
    if (context.response) return context.response;

    const { data, error } = await supabase.rpc('submit_santa_savings_letter', {
      p_good_deed: goodDeed || null,
      p_letter: letter,
      p_merchant_id: context.merchantId,
    });
    return error ? rpcFailure(error) : NextResponse.json(data, { headers });
  } catch {
    return failure(500, 'Santa Savings is temporarily unavailable.');
  }
}
