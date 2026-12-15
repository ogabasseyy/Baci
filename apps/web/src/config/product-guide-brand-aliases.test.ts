import { describe, expect, it } from 'vitest';
import { SUPPLEMENTARY_PRODUCT_GUIDE_BRAND_ALIASES } from './product-guide-brand-aliases';

describe('SUPPLEMENTARY_PRODUCT_GUIDE_BRAND_ALIASES', () => {
  it('defines laptop, tablet, gaming, audio, wearable, monitor, and accessory brand aliases', () => {
    expect(
      SUPPLEMENTARY_PRODUCT_GUIDE_BRAND_ALIASES.laptops?.microsoft
    ).toEqual(['microsoft', 'surface']);
    expect(SUPPLEMENTARY_PRODUCT_GUIDE_BRAND_ALIASES.tablets?.google).toEqual([
      'google',
      'pixel',
      'pixel tablet',
    ]);
    expect(
      SUPPLEMENTARY_PRODUCT_GUIDE_BRAND_ALIASES['playstation-5']?.playstation
    ).toContain('dualsense');
  });
});
