import type { SupabaseClient } from '@supabase/supabase-js';
import { type NextRequest, NextResponse } from 'next/server';
import { getSavingsIdentifierParams } from '@/app/api/storefront/customer/savings/shared';
import { authenticateApiRequest } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import { logger } from '@/lib/logger';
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
const campaignPhases = new Set(['disabled', 'upcoming', 'open', 'closed']);
type RpcStage = 'read_campaign' | 'submit_letter';
type FailureStage =
  | RpcStage
  | 'authenticate'
  | 'check_csrf'
  | 'resolve_merchant'
  | 'campaign_response'
  | 'letter_response';

function failure(status: number, error: string, code?: string) {
  return NextResponse.json(
    { error, ...(code ? { code } : {}) },
    { headers, status }
  );
}

function unexpectedFailure(
  stage: FailureStage,
  merchantId?: string,
  sqlState?: string
) {
  // Only keep an RPC SQLSTATE. Exception text and RPC details may be sensitive.
  logger.error({
    message: 'Santa Savings request failed',
    stage,
    ...(merchantId && { merchantId }),
    ...(sqlState && /^[0-9A-Z]{5}$/.test(sqlState) && { code: sqlState }),
  });
  return failure(500, 'Santa Savings is temporarily unavailable.');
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

function rpcFailure(
  error: { message: string; code: string },
  stage: RpcStage,
  merchantId: string
) {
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
  return unexpectedFailure(stage, merchantId, error.code);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCampaignResponse(data: unknown) {
  return (
    isRecord(data) &&
    typeof data.phase === 'string' &&
    campaignPhases.has(data.phase) &&
    (data.plan === null || isRecord(data.plan))
  );
}

function isLetterResponse(data: unknown) {
  return (
    isRecord(data) &&
    (data.decision === 'approved' || data.decision === 'review') &&
    typeof data.verifiedAmount === 'number' &&
    Number.isFinite(data.verifiedAmount) &&
    data.verifiedAmount >= 0 &&
    (data.alreadySubmitted === undefined ||
      typeof data.alreadySubmitted === 'boolean')
  );
}

export async function GET(request: NextRequest) {
  let stage: FailureStage = 'authenticate';
  let merchantId: string | undefined;
  try {
    const supabase = await authenticateCustomer(request);
    if (!supabase) return failure(401, signInMessage);
    stage = 'resolve_merchant';
    const context = await resolveMerchant(request, supabase);
    if (context.response) return context.response;
    merchantId = context.merchantId;
    stage = 'read_campaign';
    const { data, error } = await supabase.rpc('get_santa_savings_campaign', {
      p_merchant_id: merchantId,
    });
    if (error) return rpcFailure(error, stage, merchantId);
    stage = 'campaign_response';
    if (!isCampaignResponse(data)) return unexpectedFailure(stage, merchantId);
    return NextResponse.json(data, { headers });
  } catch {
    return unexpectedFailure(stage, merchantId);
  }
}

export async function POST(request: NextRequest) {
  let stage: FailureStage = 'authenticate';
  let merchantId: string | undefined;
  try {
    const supabase = await authenticateCustomer(request);
    if (!supabase) return failure(401, signInMessage);
    stage = 'check_csrf';
    const csrf = await checkCsrfProtection(request);
    if (!csrf.valid)
      return csrf.response ?? failure(403, 'Request could not be verified.');

    const parsed = santaSavingsLetterSchema.safeParse(
      await request.json().catch(() => null)
    );
    if (!parsed.success)
      return failure(400, invalidLetterMessage, invalidLetterCode);
    stage = 'resolve_merchant';
    const context = await resolveMerchant(request, supabase);
    if (context.response) return context.response;
    merchantId = context.merchantId;

    // The RPC validates plain text for both HTTP requests and direct callers.
    stage = 'submit_letter';
    const { data, error } = await supabase.rpc('submit_santa_savings_letter', {
      p_good_deed: parsed.data.goodDeed ?? null,
      p_letter: parsed.data.letter,
      p_merchant_id: merchantId,
    });
    if (error) return rpcFailure(error, stage, merchantId);
    stage = 'letter_response';
    if (!isLetterResponse(data)) return unexpectedFailure(stage, merchantId);
    return NextResponse.json(data, { headers });
  } catch {
    return unexpectedFailure(stage, merchantId);
  }
}
