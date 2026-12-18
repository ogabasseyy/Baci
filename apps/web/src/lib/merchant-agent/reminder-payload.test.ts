import { describe, expect, it } from 'vitest';
import { normalizeWhatsAppPhone } from './reminder-payload';

describe('normalizeWhatsAppPhone', () => {
  it('normalizes Nigerian national numbers to international 234 format', () => {
    expect(normalizeWhatsAppPhone('08030000000')).toBe('2348030000000');
    expect(normalizeWhatsAppPhone('0803-000-0000')).toBe('2348030000000');
    expect(normalizeWhatsAppPhone('8030000000')).toBe('2348030000000');
  });

  it('preserves valid international numbers and strips leading + or 00', () => {
    expect(normalizeWhatsAppPhone('+234 803 000 0000')).toBe('2348030000000');
    expect(normalizeWhatsAppPhone('002348030000000')).toBe('2348030000000');
    expect(normalizeWhatsAppPhone('+44 7911 123456')).toBe('447911123456');
  });

  it('returns null for invalid or missing phone numbers so links fall back cleanly', () => {
    expect(normalizeWhatsAppPhone(null)).toBeNull();
    expect(normalizeWhatsAppPhone('')).toBeNull();
    expect(normalizeWhatsAppPhone('12345')).toBeNull();
    expect(normalizeWhatsAppPhone('0000000000000')).toBeNull();
  });
});
