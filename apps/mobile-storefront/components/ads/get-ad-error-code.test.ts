import { describe, expect, it } from '@jest/globals';
import { getAdErrorCode } from './get-ad-error-code';

describe('getAdErrorCode', () => {
  it('returns the error code when present as a non-empty string', () => {
    const error = Object.assign(new Error('no-fill'), {
      code: 'googleMobileAds/no-fill',
    });

    expect(getAdErrorCode(error)).toBe('googleMobileAds/no-fill');
  });

  it('returns unknown when the code is missing, blank, or non-string', () => {
    expect(getAdErrorCode(new Error('failed'))).toBe('unknown');
    expect(getAdErrorCode({ code: '   ' })).toBe('unknown');
    expect(getAdErrorCode({ code: 3 })).toBe('unknown');
    expect(getAdErrorCode(null)).toBe('unknown');
    expect(getAdErrorCode(undefined)).toBe('unknown');
  });
});
