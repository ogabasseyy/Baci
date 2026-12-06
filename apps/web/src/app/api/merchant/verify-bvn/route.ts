import { type NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/api-auth';
import { isBaciPaystackSettlementCountry } from '@/lib/checkout/payment-gateway-availability';
import { checkCsrfProtection } from '@/lib/csrf';
import { getMerchantForApiRequest } from '@/lib/get-merchant-for-api-request';
import { getMonnifyToken } from '@/lib/monnify';
import { getMonnifyBaseUrl } from '@/lib/monnify-provider-config';
import { bvnVerifySchema } from '@/schemas/verification';
import { getVerificationRateLimitError } from '../verification-rate-limit';
import {
  formatDateOfBirthForMonnify,
  isMerchantBvnAlreadyVerified,
  mapMonnifyBvnErrorResponse,
} from './monnify-bvn-helpers';
import { analyzeBvnMatchResult } from './normalize-bvn-match-result';

const MOBILE_REGEX = /^0\d{10}$/;

export async function POST(request: NextRequest) {
  const auth = await authenticateApiRequest(request);
  if (auth.error || !auth.user || !auth.supabase) {
    return NextResponse.json(
      { error: auth.error ?? 'Unauthorized' },
      { status: 401 }
    );
  }

  const { valid, response } = await checkCsrfProtection(request);
  if (!valid) {
    return (
      response ??
      NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 })
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid request body' },
      { status: 400 }
    );
  }

  const parsed = bvnVerifySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const {
    bvn,
    firstName,
    middleName,
    lastName,
    dateOfBirth,
    mobileNo,
    merchantId,
  } = parsed.data;
  const merchantContext = await getMerchantForApiRequest(
    auth.supabase,
    auth.user.id,
    { requestedMerchantId: merchantId }
  );
  if (!merchantContext) {
    return NextResponse.json({ error: 'Merchant not found' }, { status: 404 });
  }
  if (!merchantContext.staffAccess.isOwner) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { data: merchantRecord, error: merchantError } = await auth.supabase
    .from('merchants')
    .select('country, phone')
    .eq('id', merchantContext.merchantId)
    .maybeSingle();
  if (merchantError) {
    console.error(
      'verify-bvn: failed to load merchant verification details',
      merchantError
    );
    return NextResponse.json(
      { error: 'Unable to load merchant verification details' },
      { status: 500 }
    );
  }
  if (!merchantRecord) {
    return NextResponse.json({ error: 'Merchant not found' }, { status: 404 });
  }
  if (!isBaciPaystackSettlementCountry(merchantRecord.country)) {
    return NextResponse.json(
      { error: 'BVN verification is only available for Nigerian merchants' },
      { status: 400 }
    );
  }

  const preflightRateLimitError = await getVerificationRateLimitError(
    auth.supabase,
    auth.user.id,
    'verify-bvn-preflight',
    30
  );
  if (preflightRateLimitError) return preflightRateLimitError;

  const { data: verificationFlags, error: flagsError } =
    await auth.supabase.rpc('get_merchant_verification_flags', {
      p_merchant_id: merchantContext.merchantId,
    });
  if (flagsError) {
    console.error('verify-bvn: failed to load verification flags', flagsError);
    return NextResponse.json(
      { error: 'Unable to check BVN verification status' },
      { status: 500 }
    );
  }
  if (isMerchantBvnAlreadyVerified(verificationFlags)) {
    return NextResponse.json({ verified: true, alreadyVerified: true });
  }

  let effectiveMobileNo = mobileNo?.trim() ?? '';

  if (!effectiveMobileNo) {
    effectiveMobileNo = merchantRecord.phone?.trim() ?? '';
  }

  if (!MOBILE_REGEX.test(effectiveMobileNo)) {
    return NextResponse.json(
      { error: 'Add a valid store phone number before verifying BVN' },
      { status: 400 }
    );
  }

  const fullName = [firstName, middleName, lastName].filter(Boolean).join(' ');

  try {
    const monnifyDateOfBirth = formatDateOfBirthForMonnify(dateOfBirth);

    const providerRateLimitError = await getVerificationRateLimitError(
      auth.supabase,
      auth.user.id,
      'verify-bvn',
      3,
      60
    );
    if (providerRateLimitError) return providerRateLimitError;

    const token = await getMonnifyToken();

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);

    let monnifyRes: Response;
    try {
      monnifyRes = await fetch(
        `${getMonnifyBaseUrl()}/api/v1/vas/bvn-details-match`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            bvn,
            name: fullName,
            dateOfBirth: monnifyDateOfBirth,
            mobileNo: effectiveMobileNo,
          }),
          signal: controller.signal,
        }
      );
    } finally {
      clearTimeout(timeout);
    }

    if (!monnifyRes.ok) {
      return mapMonnifyBvnErrorResponse(monnifyRes);
    }

    const analyzed = analyzeBvnMatchResult(await monnifyRes.json());

    if (!analyzed) {
      console.error('verify-bvn: unexpected Monnify response structure');
      return NextResponse.json(
        { error: 'BVN verification service returned invalid data' },
        { status: 502 }
      );
    }

    const { result: matchResult, diagnostics } = analyzed;

    if (matchResult.verified) {
      if (diagnostics?.nameStatus === 'PARTIAL_MATCH') {
        console.info('verify-bvn: accepted partial name match', {
          merchantId: merchantContext.merchantId,
          nameMatchPercentage: diagnostics.nameMatchPercentage ?? null,
        });
      }

      const { error: rpcError } = await auth.supabase.rpc(
        'record_bvn_verification',
        {
          p_merchant_id: merchantContext.merchantId,
          p_bvn: bvn,
          p_first_name: firstName,
          p_last_name: lastName,
          p_date_of_birth: dateOfBirth,
        }
      );

      if (rpcError) {
        console.error('record_bvn_verification error:', rpcError);
        return NextResponse.json(
          { error: 'Failed to record verification' },
          { status: 500 }
        );
      }
    } else {
      console.warn('verify-bvn: provider mismatch', {
        merchantId: merchantContext.merchantId,
        mismatchFields: matchResult.mismatchFields ?? [],
        nameStatus: diagnostics?.nameStatus ?? null,
        nameMatchPercentage: diagnostics?.nameMatchPercentage ?? null,
        dateOfBirthStatus: diagnostics?.dateOfBirthStatus ?? null,
        mobileNumberStatus: diagnostics?.mobileNumberStatus ?? null,
      });
    }

    return NextResponse.json(matchResult);
  } catch (err) {
    const errorMessage =
      err instanceof Error ? err.message : 'Unknown BVN verification error';
    console.error('verify-bvn error:', errorMessage);

    if (errorMessage === 'Invalid date of birth format') {
      return NextResponse.json(
        { error: 'Date of birth must use YYYY-MM-DD format' },
        { status: 400 }
      );
    }

    if (errorMessage === 'Monnify credentials not configured') {
      return NextResponse.json(
        {
          error:
            'BVN verification is not configured on this environment yet. Add Monnify credentials to continue.',
          code: 'bvn_verification_unconfigured',
        },
        { status: 503 }
      );
    }

    return NextResponse.json(
      { error: 'BVN verification failed' },
      { status: 500 }
    );
  }
}
