import { describe, expect, it } from 'vitest';
import {
  paystackIdNumberSchema,
  paystackMinorIntSchema,
} from './paystack-verification-numbers';

describe('paystack verification number schemas', () => {
  it('parses valid numeric and stringified non-negative minor integers', () => {
    expect(paystackMinorIntSchema.parse(0)).toBe(0);
    expect(paystackMinorIntSchema.parse('28880478')).toBe(28880478);
    expect(paystackMinorIntSchema.safeParse(-1).success).toBe(false);
    expect(paystackMinorIntSchema.safeParse('288804.78').success).toBe(false);
  });

  it('parses valid positive integer IDs and rejects zero or decimals', () => {
    expect(paystackIdNumberSchema.parse(5190837421)).toBe(5190837421);
    expect(paystackIdNumberSchema.parse('987654')).toBe(987654);
    expect(paystackIdNumberSchema.safeParse(0).success).toBe(false);
    expect(paystackIdNumberSchema.safeParse('0').success).toBe(false);
    expect(paystackIdNumberSchema.safeParse('12.3').success).toBe(false);
  });
});
