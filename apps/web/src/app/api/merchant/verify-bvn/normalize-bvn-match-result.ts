export type BvnMatchStatus = 'FULL_MATCH' | 'PARTIAL_MATCH' | 'NO_MATCH';

export type BvnMismatchField = 'name' | 'date_of_birth' | 'mobile_number';

export interface BvnMatchDiagnostics {
  nameStatus?: BvnMatchStatus;
  nameMatchPercentage?: number | null;
  dateOfBirthStatus?: BvnMatchStatus;
  mobileNumberStatus?: BvnMatchStatus;
}

export interface NormalizedBvnMatchResult {
  verified: boolean;
  mismatchFields?: BvnMismatchField[];
}

export interface AnalyzedBvnMatchResult {
  result: NormalizedBvnMatchResult;
  diagnostics?: BvnMatchDiagnostics;
}

// Nigerian BVNs commonly include a middle name (3+ tokens). When a merchant
// enters First + Last and omits their middle name, Monnify returns
// PARTIAL_MATCH (~66.7%). Only accept >= 60% when DOB and mobile are FULL_MATCH.
export const MIN_PARTIAL_NAME_MATCH_PERCENTAGE = 60;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getMatchStatus(value: unknown): BvnMatchStatus | null {
  return value === 'FULL_MATCH' ||
    value === 'PARTIAL_MATCH' ||
    value === 'NO_MATCH'
    ? value
    : null;
}

function parseMatchPercentage(value: unknown): number | null {
  let parsed: number | null = null;

  if (typeof value === 'number') {
    parsed = Number.isFinite(value) ? value : null;
  } else if (typeof value === 'string') {
    const cleaned = value.trim().replace(/%$/, '').trim();
    if (cleaned) {
      const candidate = Number(cleaned);
      parsed = Number.isFinite(candidate) ? candidate : null;
    }
  }

  if (parsed === null || parsed < 0 || parsed > 100) {
    return null;
  }

  return parsed;
}

export function analyzeBvnMatchResult(
  payload: unknown
): AnalyzedBvnMatchResult | null {
  if (!isRecord(payload) || !isRecord(payload.responseBody)) return null;

  // Older Monnify responses omitted this envelope. Preserve that compatibility,
  // but never trust a body when the envelope explicitly reports a failure.
  const responseCode = payload.responseCode;
  const isSuccessfulResponseCode = responseCode === '0' || responseCode === 0;
  if (
    payload.requestSuccessful === false ||
    (Object.hasOwn(payload, 'responseCode') && !isSuccessfulResponseCode)
  ) {
    return null;
  }

  const body = payload.responseBody;
  if (typeof body.bvnInformationMatch === 'boolean') {
    return { result: { verified: body.bvnInformationMatch } };
  }

  const nameStatus = isRecord(body.name)
    ? getMatchStatus(body.name.matchStatus)
    : null;
  const dateOfBirthStatus = getMatchStatus(body.dateOfBirth);
  const mobileNumberStatus = getMatchStatus(body.mobileNo);

  if (nameStatus && dateOfBirthStatus && mobileNumberStatus) {
    const nameMatchPercentage = isRecord(body.name)
      ? parseMatchPercentage(body.name.matchPercentage)
      : null;
    const diagnostics: BvnMatchDiagnostics = {
      nameStatus,
      nameMatchPercentage,
      dateOfBirthStatus,
      mobileNumberStatus,
    };
    const isAcceptablePartialNameMatch =
      nameStatus === 'PARTIAL_MATCH' &&
      dateOfBirthStatus === 'FULL_MATCH' &&
      mobileNumberStatus === 'FULL_MATCH' &&
      nameMatchPercentage !== null &&
      nameMatchPercentage >= MIN_PARTIAL_NAME_MATCH_PERCENTAGE;

    const mismatchFields: BvnMismatchField[] = [];
    if (nameStatus !== 'FULL_MATCH' && !isAcceptablePartialNameMatch) {
      mismatchFields.push('name');
    }
    if (dateOfBirthStatus !== 'FULL_MATCH') {
      mismatchFields.push('date_of_birth');
    }
    if (mobileNumberStatus !== 'FULL_MATCH') {
      mismatchFields.push('mobile_number');
    }

    return {
      result:
        mismatchFields.length === 0
          ? { verified: true }
          : { verified: false, mismatchFields },
      diagnostics,
    };
  }

  const legacyStatus = getMatchStatus(body.matchStatus);
  if (legacyStatus) {
    return { result: { verified: legacyStatus === 'FULL_MATCH' } };
  }

  return null;
}

export default function normalizeBvnMatchResult(
  payload: unknown
): NormalizedBvnMatchResult | null {
  return analyzeBvnMatchResult(payload)?.result ?? null;
}
