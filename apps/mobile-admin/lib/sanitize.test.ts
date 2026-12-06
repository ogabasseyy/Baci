import { describe, expect, it } from 'vitest';
import { sanitizeDeliveryPhone, sanitizePhone } from './sanitize';

describe('sanitizePhone', () => {
  it('strips unexpected characters while preserving phone punctuation', () => {
    expect(sanitizePhone('  +234 (801) 234-5678 ext! ')).toBe(
      '+234 (801) 234-5678'
    );
    expect(sanitizePhone('<0801 234 5678>')).toBe('0801 234 5678');
  });
});

describe('sanitizeDeliveryPhone', () => {
  it('accepts valid delivery phones across the 7 to 15 digit boundaries', () => {
    expect(sanitizeDeliveryPhone('0801234')).toBe('0801234');
    expect(sanitizeDeliveryPhone('+123456789012345')).toBe('+123456789012345');
    expect(sanitizeDeliveryPhone('  +234 (801) 234-5678  ')).toBe(
      '+234 (801) 234-5678'
    );
    expect(sanitizeDeliveryPhone('<0801 234 5678>')).toBe('0801 234 5678');
  });

  it('rejects out-of-range digit counts, misplaced plus signs, and punctuation-only values', () => {
    expect(sanitizeDeliveryPhone('')).toBe('');
    expect(sanitizeDeliveryPhone('080123')).toBe('');
    expect(sanitizeDeliveryPhone('0801234567890123')).toBe('');
    expect(sanitizeDeliveryPhone('0801+2345678')).toBe('');
    expect(sanitizeDeliveryPhone('++2348012345678')).toBe('');
    expect(sanitizeDeliveryPhone('---()')).toBe('');
  });
});
