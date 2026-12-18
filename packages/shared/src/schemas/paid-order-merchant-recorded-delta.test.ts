import { describe, expect, it } from 'vitest';
import { merchantRecordedDeltaSchema } from './paid-order-merchant-recorded-delta';

describe('merchantRecordedDeltaSchema', () => {
  it('accepts cash without a receipt and rejects extra fields', () => {
    expect(merchantRecordedDeltaSchema.parse({ method: 'cash' })).toEqual({
      method: 'cash',
    });
    for (const input of [
      { method: 'cash', receiptReference: 'RECEIPT1' },
      { method: 'cash', amount: 400 },
      { method: 'credit_direct' },
    ]) {
      expect(merchantRecordedDeltaSchema.safeParse(input).success).toBe(false);
    }
  });

  it.each([
    'bank_transfer',
    'pos',
  ])('bounds and trims %s references', (method) => {
    for (const receiptReference of ['Ab1-_:/.', 'X'.repeat(100)]) {
      expect(
        merchantRecordedDeltaSchema.parse({
          method,
          receiptReference: ` ${receiptReference} `,
        })
      ).toEqual({ method, receiptReference });
    }
    for (const receiptReference of [
      undefined,
      'A'.repeat(7),
      'A'.repeat(101),
      '-INVALID',
      'A INVALID',
    ]) {
      expect(
        merchantRecordedDeltaSchema.safeParse({ method, receiptReference })
          .success
      ).toBe(false);
    }
  });
});
