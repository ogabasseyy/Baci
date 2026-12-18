import { describe, expect, it } from 'vitest';
import { normalizeHexColor } from './normalize-hex-color';

describe('normalizeHexColor', () => {
  it('expands valid 3-digit hex colors with surrounding whitespace trimmed', () => {
    expect(normalizeHexColor('#abc')).toBe('#aabbcc');
    expect(normalizeHexColor('  #F0A  ')).toBe('#FF00AA');
  });

  it('preserves valid 6-digit hex colors', () => {
    expect(normalizeHexColor('#1a2b3c')).toBe('#1a2b3c');
    expect(normalizeHexColor(' #ABCDEF ')).toBe('#ABCDEF');
  });

  it('returns null for missing or invalid hex strings', () => {
    expect(normalizeHexColor(undefined)).toBeNull();
    expect(normalizeHexColor('')).toBeNull();
    expect(normalizeHexColor('   ')).toBeNull();
    expect(normalizeHexColor('abc')).toBeNull();
    expect(normalizeHexColor('#12')).toBeNull();
    expect(normalizeHexColor('#1234')).toBeNull();
    expect(normalizeHexColor('#12345678')).toBeNull();
    expect(normalizeHexColor('#ggg')).toBeNull();
    expect(normalizeHexColor('red')).toBeNull();
  });
});
