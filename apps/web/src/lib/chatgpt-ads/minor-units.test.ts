import { describe, expect, it } from 'vitest';
import { toChatgptMinorUnits } from './minor-units';

describe('ChatGPT minor units', () => {
  it.each([
    [0, 'NGN', 0],
    [125.25, 'NGN', 12525],
    [125.5, 'JPY', 126],
    [1.234, 'KWD', 1234],
    [Number.MAX_SAFE_INTEGER, 'JPY', Number.MAX_SAFE_INTEGER],
  ] as const)('converts %s %s at currency precision', (value, currency, expected) => {
    expect(toChatgptMinorUnits(value, currency)).toBe(expected);
  });
  it.each([
    [-0.01, 'NGN'],
    [Number.NaN, 'NGN'],
    [Number.POSITIVE_INFINITY, 'USD'],
    [1, 'BAD'],
    [Number.MAX_SAFE_INTEGER, 'NGN'],
  ] as const)('rejects invalid or unsafe %s %s', (value, currency) => {
    expect(() => toChatgptMinorUnits(value, currency)).toThrow(
      'invalid_chatgpt_amount'
    );
  });
});
