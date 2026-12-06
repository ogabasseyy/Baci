import { NextResponse } from 'next/server';

const MONNIFY_MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(
  ' '
);

const SAFE_MONNIFY_VALIDATION_MESSAGES = new Set([
  'Invalid date format supplied. Accepted date format - dd-MMM-yyyy',
]);

function getSafeMonnifyValidationMessage(message: string) {
  return SAFE_MONNIFY_VALIDATION_MESSAGES.has(message)
    ? message
    : 'Invalid BVN verification details provided.';
}

export function formatDateOfBirthForMonnify(dateOfBirth: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) {
    throw new Error('Invalid date of birth format');
  }

  const [year, month, day] = dateOfBirth.split('-').map(Number);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (
    !year ||
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    throw new Error('Invalid date of birth format');
  }

  const monthLabel = MONNIFY_MONTHS[month - 1];
  return `${String(day).padStart(2, '0')}-${monthLabel}-${year}`;
}

export function isMerchantBvnAlreadyVerified(flags: unknown): boolean {
  const row = Array.isArray(flags) ? flags[0] : flags;
  return (
    typeof row === 'object' &&
    row !== null &&
    !Array.isArray(row) &&
    'bvn_verified' in row &&
    (row as { bvn_verified?: unknown }).bvn_verified === true
  );
}

export async function mapMonnifyBvnErrorResponse(
  monnifyRes: Response
): Promise<NextResponse> {
  let upstreamMessage = `Monnify BVN check failed: ${monnifyRes.status}`;

  try {
    const errorPayload = (await monnifyRes.json()) as {
      message?: string;
      responseMessage?: string;
    };
    upstreamMessage =
      errorPayload.responseMessage?.trim() ||
      errorPayload.message?.trim() ||
      upstreamMessage;
  } catch {
    // Ignore parse failures and fall back to the HTTP status message.
  }

  if (upstreamMessage.toLowerCase().includes('restricted account')) {
    return NextResponse.json(
      {
        error:
          'BVN verification is temporarily unavailable because the Monnify account is restricted.',
        code: 'bvn_verification_provider_restricted',
      },
      { status: 503 }
    );
  }

  if (monnifyRes.status === 400 || monnifyRes.status === 422) {
    return NextResponse.json(
      { error: getSafeMonnifyValidationMessage(upstreamMessage) },
      { status: 400 }
    );
  }

  if (monnifyRes.status === 401 || monnifyRes.status === 403) {
    return NextResponse.json(
      {
        error: 'BVN verification provider authentication failed.',
        code: 'bvn_verification_provider_auth_failed',
      },
      { status: 502 }
    );
  }

  if (monnifyRes.status === 429) {
    return NextResponse.json(
      {
        error: 'BVN verification is temporarily unavailable.',
        code: 'bvn_verification_provider_rate_limited',
      },
      { status: 503 }
    );
  }

  return NextResponse.json(
    {
      error: 'BVN verification is temporarily unavailable.',
      code: 'bvn_verification_provider_unavailable',
    },
    { status: 502 }
  );
}
