// @vitest-environment node

import { describe, expect, it } from 'vitest';
import { insuranceRenewSchema } from './insurance-renew';

describe('insuranceRenewSchema', () => {
  const validId = '11111111-1111-4111-8111-111111111111';

  it('parses valid policy renewal payloads and defaults previewOnly to false', () => {
    expect(insuranceRenewSchema.parse({ policyId: validId })).toEqual({
      policyId: validId,
      previewOnly: false,
    });
    expect(
      insuranceRenewSchema.parse({ policyId: validId, previewOnly: true })
    ).toEqual({
      policyId: validId,
      previewOnly: true,
    });
  });

  it('rejects non-UUID policyId values or invalid previewOnly types', () => {
    expect(
      insuranceRenewSchema.safeParse({ policyId: 'not-a-uuid' }).success
    ).toBe(false);
    expect(
      insuranceRenewSchema.safeParse({ policyId: validId, previewOnly: 'yes' })
        .success
    ).toBe(false);
  });
});
