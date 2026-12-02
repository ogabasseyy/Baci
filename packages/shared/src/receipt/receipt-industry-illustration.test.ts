import { describe, expect, it } from 'vitest';
import { renderReceiptIndustryIllustration } from './receipt-industry-illustration';

describe('renderReceiptIndustryIllustration', () => {
  it('renders distinct inline SVG doodles per business type', () => {
    const electronics = renderReceiptIndustryIllustration('electronics');
    const fashion = renderReceiptIndustryIllustration('fashion');
    const food = renderReceiptIndustryIllustration('food-beverage');
    const fallback = renderReceiptIndustryIllustration(null);

    expect(electronics).toContain('class="header-doodle"');
    expect(electronics).toContain('<svg');
    expect(electronics).not.toBe(fashion);
    expect(fashion).not.toBe(food);
    expect(electronics).not.toBe(fallback);
  });

  it('normalizes casing and whitespace before matching business types', () => {
    expect(renderReceiptIndustryIllustration('  ELECTRONICS  ')).toBe(
      renderReceiptIndustryIllustration('electronics')
    );
  });
});
