import { describe, expect, it } from 'vitest';
import {
  areCompareProductsEligible,
  buildCompareValueFaqAnswer,
} from './compare-product-eligibility';

describe('compare-product-eligibility', () => {
  it('rejects compare pairs when either product is archived', () => {
    expect(
      areCompareProductsEligible({ status: 'active' }, { status: 'active' })
    ).toBe(true);
    expect(
      areCompareProductsEligible({ status: 'archived' }, { status: 'active' })
    ).toBe(false);
    expect(
      areCompareProductsEligible({ status: 'active' }, { status: 'ARCHIVED' })
    ).toBe(false);
  });

  it('builds neutral value FAQ guidance without confirm-availability boilerplate', () => {
    expect(
      buildCompareValueFaqAnswer({
        leftName: 'iPhone 16',
        rightName: 'iPhone 15',
        differenceLabels: 'chipset and camera',
      })
    ).toBe(
      'iPhone 16 is the better fit if its advantages in chipset matter more than the savings on iPhone 15; otherwise compare current variant prices and specifications before ordering.'
    );
  });
});
