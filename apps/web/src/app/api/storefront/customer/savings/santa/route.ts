import type { SupabaseClient } from '@supabase/supabase-js';
import { type NextRequest, NextResponse } from 'next/server';
import { getSavingsIdentifierParams } from '@/app/api/storefront/customer/savings/shared';
import { authenticateApiRequest } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import { resolveWalletTopUpMerchant } from '@/lib/resolve-wallet-top-up-merchant';
import { customerSavingsGoalsQuerySchema } from '@/schemas/customer-savings';
import { santaSavingsLetterSchema } from '@/schemas/santa-savings';

const headers = { 'Cache-Control': 'no-store' };
const signInMessage = 'Sign in to open the Santa Savings Challenge.';
const invalidLetterCode = 'SANTA_INVALID_LETTER';
const invalidLetterMessage = 'Enter a valid Santa letter.';
const conflicts: Record<string, string> = {
  SANTA_CAMPAIGN_CLOSED: 'The Santa Savings Challenge is closed.',
  SANTA_GOAL_CHANGED:
    'This device plan is no longer eligible for its Santa letter.',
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

function rpcFailure(error: { message: string; code: string }) {
  if (error.code === '42501') {
    if (error.message === 'authentication_required')
      return failure(401, signInMessage);
    return failure(403, 'This challenge is unavailable.');
  }
  // P0001 identifies a deliberate PL/pgSQL raise. These SANTA_* values are
  // stable RPC identifiers; the route owns the copy displayed to shoppers.
  if (error.code === 'P0001') {
    if (error.message === invalidLetterCode)
      return failure(400, invalidLetterMessage, invalidLetterCode);
    if (error.message === 'SANTA_GOAL_REQUIRED')
      return failure(
        404,
        'Create a Santa challenge plan first.',
        error.message
      );
    if (Object.hasOwn(conflicts, error.message)) {
      return failure(409, conflicts[error.message], error.message);
    }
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
    if (!supabase) return failure(401, signInMessage);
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
    if (!supabase) return failure(401, signInMessage);
    const csrf = await checkCsrfProtection(request);
    if (!csrf.valid)
      return csrf.response ?? failure(403, 'Request could not be verified.');

    const parsed = santaSavingsLetterSchema.safeParse(
      await request.json().catch(() => null)
    );
    if (!parsed.success)
      return failure(400, invalidLetterMessage, invalidLetterCode);
    const context = await resolveMerchant(request, supabase);
    if (context.response) return context.response;

    // The RPC validates plain text for both HTTP requests and direct callers.
    const { data, error } = await supabase.rpc('submit_santa_savings_letter', {
      p_good_deed: parsed.data.goodDeed ?? null,
      p_letter: parsed.data.letter,
      p_merchant_id: context.merchantId,
    });
    return error ? rpcFailure(error) : NextResponse.json(data, { headers });
  } catch {
    return failure(500, 'Santa Savings is temporarily unavailable.');
  }
}
