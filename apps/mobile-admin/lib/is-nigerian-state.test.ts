import { describe, expect, it } from 'vitest';
import { isNigerianState } from './is-nigerian-state';

describe('isNigerianState', () => {
  it('recognizes official names, aliases, and NG-prefixed codes', () => {
    expect(isNigerianState('Lagos')).toBe(true);
    expect(isNigerianState('Rivers state')).toBe(true);
    expect(isNigerianState('FCT - Abuja')).toBe(true);
    expect(isNigerianState('NG-LA')).toBe(true);
  });

  it('rejects foreign states, ambiguous codes, blank values, and non-strings', () => {
    expect(isNigerianState('LA')).toBe(false);
    expect(isNigerianState('Ontario')).toBe(false);
    expect(isNigerianState('  ')).toBe(false);
    expect(isNigerianState(null)).toBe(false);
  });
});
