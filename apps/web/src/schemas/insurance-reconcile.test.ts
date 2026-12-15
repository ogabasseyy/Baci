// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { reconcilePolicySchema } from '@/schemas/insurance-reconcile';

describe('reconcilePolicySchema', () => {
  it('accepts a valid UUID policyId', () => {
    const validUuid = '123e4567-e89b-12d3-a456-426614174000';
    const result = reconcilePolicySchema.safeParse({ policyId: validUuid });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({ policyId: validUuid });
    }
  });

  it('rejects a malformed UUID policyId', () => {
    const result = reconcilePolicySchema.safeParse({ policyId: 'not-a-uuid' });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe('Invalid policy ID');
    }
  });

  it('rejects missing or non-string policyId values', () => {
    const missing = reconcilePolicySchema.safeParse({});
    const nonString = reconcilePolicySchema.safeParse({ policyId: 12345 });

    expect(missing.success).toBe(false);
    expect(nonString.success).toBe(false);
  });
});
