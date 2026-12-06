import { describe, expect, it } from 'vitest';
import {
  formatDateOfBirthForMonnify,
  isMerchantBvnAlreadyVerified,
  mapMonnifyBvnErrorResponse,
} from './monnify-bvn-helpers';

describe('formatDateOfBirthForMonnify', () => {
  it('formats YYYY-MM-DD dates as dd-MMM-yyyy', () => {
    expect(formatDateOfBirthForMonnify('1990-01-15')).toBe('15-Jan-1990');
    expect(formatDateOfBirthForMonnify('2000-02-29')).toBe('29-Feb-2000');
  });

  it('rejects impossible calendar dates and malformed strings', () => {
    for (const invalid of [
      '2025-02-30',
      '2025-04-31',
      '0000-01-01',
      '15-01-1990',
    ]) {
      expect(() => formatDateOfBirthForMonnify(invalid)).toThrow(
        'Invalid date of birth format'
      );
    }
  });
});

describe('isMerchantBvnAlreadyVerified', () => {
  it('accepts object and single-row array payloads with bvn_verified: true', () => {
    expect(isMerchantBvnAlreadyVerified({ bvn_verified: true })).toBe(true);
    expect(isMerchantBvnAlreadyVerified([{ bvn_verified: true }])).toBe(true);
  });

  it('returns false for unverified, null, or unexpected shapes', () => {
    expect(isMerchantBvnAlreadyVerified({ bvn_verified: false })).toBe(false);
    expect(isMerchantBvnAlreadyVerified([])).toBe(false);
    expect(isMerchantBvnAlreadyVerified(null)).toBe(false);
    expect(isMerchantBvnAlreadyVerified('true')).toBe(false);
  });
});

describe('mapMonnifyBvnErrorResponse', () => {
  it('maps restricted account, validation, auth, rate-limit, and 5xx provider failures safely', async () => {
    const restricted = await mapMonnifyBvnErrorResponse(
      new Response(JSON.stringify({ responseMessage: 'Restricted account' }), {
        status: 400,
      })
    );
    expect(restricted.status).toBe(503);
    await expect(restricted.json()).resolves.toMatchObject({
      code: 'bvn_verification_provider_restricted',
    });

    const validation = await mapMonnifyBvnErrorResponse(
      new Response(
        JSON.stringify({
          responseMessage:
            'Invalid date format supplied. Accepted date format - dd-MMM-yyyy',
        }),
        { status: 400 }
      )
    );
    expect(validation.status).toBe(400);
    await expect(validation.json()).resolves.toEqual({
      error: 'Invalid date format supplied. Accepted date format - dd-MMM-yyyy',
    });

    const auth = await mapMonnifyBvnErrorResponse(
      new Response(null, { status: 401 })
    );
    expect(auth.status).toBe(502);

    const rateLimit = await mapMonnifyBvnErrorResponse(
      new Response(null, { status: 429 })
    );
    expect(rateLimit.status).toBe(503);

    const upstream = await mapMonnifyBvnErrorResponse(
      new Response(null, { status: 500 })
    );
    expect(upstream.status).toBe(502);
  });
});
