// @vitest-environment node

import { describe, expect, it } from 'vitest';
import { activateInsuranceSchema } from './insurance-activation';

const VALID_INPUT = {
  orderId: '11111111-1111-4111-8111-111111111111',
  orderItemId: '22222222-2222-4222-8222-222222222222',
  gender: 'Female' as const,
  dateOfBirth: '1994-05-12',
};

describe('activateInsuranceSchema', () => {
  it('accepts valid minimal and optional device metadata inputs', () => {
    expect(activateInsuranceSchema.safeParse(VALID_INPUT).success).toBe(true);

    const full = activateInsuranceSchema.safeParse({
      ...VALID_INPUT,
      imei: ' 356938099887766 ',
      serialNumber: '5CD1234567',
      deviceColor: 'Black',
      deviceMake: 'Apple',
      deviceModel: 'iPhone 16 Pro',
      deviceType: 'Phone',
    });
    expect(full.success).toBe(true);
    if (full.success) {
      expect(full.data.imei).toBe('356938099887766');
    }
  });

  it('rejects malformed UUIDs, invalid gender, future DOB, and short identifiers', () => {
    expect(
      activateInsuranceSchema.safeParse({ ...VALID_INPUT, orderId: 'bad' })
        .success
    ).toBe(false);
    expect(
      activateInsuranceSchema.safeParse({ ...VALID_INPUT, gender: 'Other' })
        .success
    ).toBe(false);
    expect(
      activateInsuranceSchema.safeParse({
        ...VALID_INPUT,
        dateOfBirth: '2999-01-01',
      }).success
    ).toBe(false);
    expect(
      activateInsuranceSchema.safeParse({ ...VALID_INPUT, imei: '123' }).success
    ).toBe(false);
    expect(
      activateInsuranceSchema.safeParse({
        ...VALID_INPUT,
        serialNumber: 'abc',
      }).success
    ).toBe(false);
  });
});
