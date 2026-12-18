import { describe, expect, it } from 'vitest';
import normalizeBvnMatchResult, {
  analyzeBvnMatchResult,
} from './normalize-bvn-match-result';

describe('normalizeBvnMatchResult', () => {
  it('identifies explicit field-level mismatches without exposing provider values', () => {
    expect(
      normalizeBvnMatchResult({
        responseBody: {
          name: { matchStatus: 'FULL_MATCH', matchPercentage: 100 },
          dateOfBirth: 'NO_MATCH',
          mobileNo: 'NO_MATCH',
        },
      })
    ).toEqual({
      verified: false,
      mismatchFields: ['date_of_birth', 'mobile_number'],
    });
  });

  it('supports the current-guide overall match boolean', () => {
    expect(
      normalizeBvnMatchResult({
        responseBody: { bvnInformationMatch: true },
      })
    ).toEqual({ verified: true });
  });

  it('rejects an explicitly unsuccessful Monnify envelope even when its body claims a match', () => {
    expect(
      normalizeBvnMatchResult({
        requestSuccessful: false,
        responseCode: '0',
        responseBody: { bvnInformationMatch: true },
      })
    ).toBeNull();
  });

  it('rejects an explicit non-success response code before reading the body', () => {
    expect(
      normalizeBvnMatchResult({
        requestSuccessful: true,
        responseCode: '99',
        responseBody: { bvnInformationMatch: true },
      })
    ).toBeNull();
  });

  it.each([
    '0',
    0,
  ])('accepts a successful numeric or string response code (%s)', (responseCode) => {
    expect(
      normalizeBvnMatchResult({
        requestSuccessful: true,
        responseCode,
        responseBody: { bvnInformationMatch: true },
      })
    ).toEqual({ verified: true });
  });

  it('reports only the name field for an explicit name mismatch', () => {
    expect(
      normalizeBvnMatchResult({
        responseBody: {
          name: {
            matchStatus: 'NO_MATCH',
            firstName: 'Provider First Name',
            lastName: 'Provider Last Name',
          },
          dateOfBirth: 'FULL_MATCH',
          mobileNo: 'FULL_MATCH',
        },
      })
    ).toEqual({ verified: false, mismatchFields: ['name'] });
  });

  it('keeps compatibility with the existing legacy match status', () => {
    expect(
      normalizeBvnMatchResult({
        responseBody: { matchStatus: 'NO_MATCH' },
      })
    ).toEqual({ verified: false });
  });

  it('rejects unrecognized provider payloads', () => {
    expect(normalizeBvnMatchResult({ responseBody: {} })).toBeNull();
  });

  it('accepts PARTIAL_MATCH on name with >= 60% numeric or percentage-string score when DOB and mobile are FULL_MATCH', () => {
    expect(
      normalizeBvnMatchResult({
        responseBody: {
          name: { matchStatus: 'PARTIAL_MATCH', matchPercentage: 67 },
          dateOfBirth: 'FULL_MATCH',
          mobileNo: 'FULL_MATCH',
        },
      })
    ).toEqual({ verified: true });

    expect(
      normalizeBvnMatchResult({
        responseBody: {
          name: { matchStatus: 'PARTIAL_MATCH', matchPercentage: '66.7%' },
          dateOfBirth: 'FULL_MATCH',
          mobileNo: 'FULL_MATCH',
        },
      })
    ).toEqual({ verified: true });
  });

  it('rejects PARTIAL_MATCH on name when matchPercentage is below 60, out of 0-100 range, missing, or non-numeric', () => {
    for (const matchPercentage of [
      -5,
      59,
      101,
      1000,
      '150%',
      undefined,
      'invalid',
    ]) {
      const analyzed = analyzeBvnMatchResult({
        responseBody: {
          name: { matchStatus: 'PARTIAL_MATCH', matchPercentage },
          dateOfBirth: 'FULL_MATCH',
          mobileNo: 'FULL_MATCH',
        },
      });
      expect(analyzed?.result).toEqual({
        verified: false,
        mismatchFields: ['name'],
      });
      if (
        typeof matchPercentage !== 'number' ||
        matchPercentage < 0 ||
        matchPercentage > 100
      ) {
        expect(analyzed?.diagnostics?.nameMatchPercentage).toBeNull();
      }
    }
  });

  it('rejects PARTIAL_MATCH on name even at >= 60% if DOB or mobile is not FULL_MATCH', () => {
    expect(
      normalizeBvnMatchResult({
        responseBody: {
          name: { matchStatus: 'PARTIAL_MATCH', matchPercentage: 80 },
          dateOfBirth: 'NO_MATCH',
          mobileNo: 'FULL_MATCH',
        },
      })
    ).toEqual({ verified: false, mismatchFields: ['name', 'date_of_birth'] });

    expect(
      normalizeBvnMatchResult({
        responseBody: {
          name: { matchStatus: 'PARTIAL_MATCH', matchPercentage: 80 },
          dateOfBirth: 'FULL_MATCH',
          mobileNo: 'NO_MATCH',
        },
      })
    ).toEqual({ verified: false, mismatchFields: ['name', 'mobile_number'] });
  });

  it('exposes non-PII diagnostics in analyzeBvnMatchResult without leaking them into result', () => {
    const analyzed = analyzeBvnMatchResult({
      responseBody: {
        name: {
          matchStatus: 'PARTIAL_MATCH',
          matchPercentage: 67,
          firstName: 'Provider Secret',
        },
        dateOfBirth: 'FULL_MATCH',
        mobileNo: 'NO_MATCH',
      },
    });

    expect(analyzed).toEqual({
      result: {
        verified: false,
        mismatchFields: ['name', 'mobile_number'],
      },
      diagnostics: {
        nameStatus: 'PARTIAL_MATCH',
        nameMatchPercentage: 67,
        dateOfBirthStatus: 'FULL_MATCH',
        mobileNumberStatus: 'NO_MATCH',
      },
    });
    expect(analyzed?.result).not.toHaveProperty('diagnostics');
  });
});
