import { describe, expect, it } from 'vitest';
import { areCompareProductsEligible } from './compare-product-eligibility';

describe('areCompareProductsEligible', () => {
  it('rejects archived comparison peers while keeping active comparisons eligible', () => {
    expect(
      areCompareProductsEligible({ status: 'active' }, { status: 'archived' })
    ).toBe(false);
    expect(
      areCompareProductsEligible({ status: 'archived' }, { status: 'active' })
    ).toBe(false);
    expect(
      areCompareProductsEligible({ status: 'active' }, { status: 'active' })
    ).toBe(true);
  });
});
