import { describe, expect, it } from 'vitest';
import { generateMetaDescription } from './meta-description';

describe('generateMetaDescription', () => {
  it('returns plain text for HTML content', () => {
    expect(
      generateMetaDescription(
        '<p>Shop <strong>phones</strong>, laptops and consoles.</p>'
      )
    ).toBe('Shop phones, laptops and consoles.');
  });

  it('removes stale absolute listed-price sentences', () => {
    expect(
      generateMetaDescription(
        'Premium foldable phone. Current listed price is NGN 2,500,000. Confirm selected variant price before checkout.'
      )
    ).toBe(
      'Premium foldable phone. Confirm selected variant price before checkout.'
    );
  });

  it('extends short descriptions when minLength fallback options are provided', () => {
    expect(
      generateMetaDescription('2-in-1', 160, {
        minLength: 110,
        fallback:
          'Buy premium laptops in Nigeria with nationwide delivery and flexible payment options.',
      })
    ).toContain('Buy premium laptops in Nigeria');
  });

  it('uses the fallback description when the source description is empty', () => {
    expect(
      generateMetaDescription('', 160, {
        minLength: 110,
        fallback:
          'Compare smartphones, laptops, and accessories with trusted quality and fast delivery across Nigeria.',
      })
    ).toBe(
      'Compare smartphones, laptops, and accessories with trusted quality and fast delivery across Nigeria.'
    );
  });

  it('does not split an emoji when truncating a long description', () => {
    const description = `${'a'.repeat(156)}🧩 trailing text`;

    const result = generateMetaDescription(description, 160);

    expect(result).toBe(`${'a'.repeat(156)}...`);
    expect(result).not.toContain(String.fromCharCode(0xd83e));
  });

  it('prefers ending on a complete sentence inside 120-160 chars instead of adding ellipsis', () => {
    const description =
      'Shop the Redmi Note 14 Pro with a 200MP camera, bright AMOLED display, and all-day battery life at Ogabassey with nationwide delivery. Compare storage tiers, warranty coverage, and flexible checkout options.';

    const result = generateMetaDescription(description, 160);

    expect(result).toBe(
      'Shop the Redmi Note 14 Pro with a 200MP camera, bright AMOLED display, and all-day battery life at Ogabassey with nationwide delivery.'
    );
    expect(result.length).toBeGreaterThanOrEqual(120);
    expect(result.length).toBeLessThanOrEqual(160);
    expect(result.endsWith('...')).toBe(false);
  });

  it('trims at a clean clause or word boundary without mid-word cutoffs', () => {
    const description =
      'Explore genuine smartphones, laptops, gaming consoles, tablets, wearables, and verified accessories with nationwide delivery across Lagos, Abuja, Port Harcourt, and other Nigerian cities';

    const result = generateMetaDescription(description, 160);

    expect(result.length).toBeGreaterThanOrEqual(120);
    expect(result.length).toBeLessThanOrEqual(160);
    expect(result).toBe(
      'Explore genuine smartphones, laptops, gaming consoles, tablets, wearables, and verified accessories with nationwide delivery across Lagos, Abuja...'
    );
  });

  it('backs up to a whole word and drops dangling connectors when no clause boundary fits', () => {
    const description =
      'Shop authentic unlocked flagship smartphones and certified laptops with fast nationwide delivery across Nigeria and flexible installment payment options for every budget and team';

    const result = generateMetaDescription(description, 160);

    expect(result.length).toBeLessThanOrEqual(160);
    expect(result).not.toMatch(/\b(?:and|for|with)\.\.\.$/);
    expect(result).toBe(
      'Shop authentic unlocked flagship smartphones and certified laptops with fast nationwide delivery across Nigeria and flexible installment payment options...'
    );
  });
});
