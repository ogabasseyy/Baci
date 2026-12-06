import { describe, expect, it } from 'vitest';
import { bvnFormSchema } from '@/schemas/bvn-verification-form';

describe('bvnFormSchema', () => {
  const validInput = {
    bvn: '12345678901',
    firstName: 'John',
    middleName: 'Emeka',
    lastName: 'Doe',
    dateOfBirth: '1990-01-15',
    mobileNo: '08012345678',
  };

  it('parses valid BVN form input with optional middleName', () => {
    const result = bvnFormSchema.safeParse(validInput);
    expect(result.success).toBe(true);

    const withoutMiddle = bvnFormSchema.safeParse({
      ...validInput,
      middleName: undefined,
    });
    expect(withoutMiddle.success).toBe(true);
  });

  it('rejects impossible calendar dates and non-past dates', () => {
    expect(
      bvnFormSchema.safeParse({ ...validInput, dateOfBirth: '2025-02-30' })
        .success
    ).toBe(false);

    const tomorrow = new Date(Date.now() + 86_400_000)
      .toISOString()
      .slice(0, 10);
    expect(
      bvnFormSchema.safeParse({ ...validInput, dateOfBirth: tomorrow }).success
    ).toBe(false);
  });

  it('rejects invalid BVN, phone format, or overly long middleName', () => {
    expect(
      bvnFormSchema.safeParse({ ...validInput, bvn: '1234567890' }).success
    ).toBe(false);
    expect(
      bvnFormSchema.safeParse({ ...validInput, mobileNo: '8012345678' }).success
    ).toBe(false);
    expect(
      bvnFormSchema.safeParse({ ...validInput, middleName: 'A'.repeat(101) })
        .success
    ).toBe(false);
  });
});
