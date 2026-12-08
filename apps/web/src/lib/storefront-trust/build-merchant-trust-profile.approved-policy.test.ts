import { OGABASSEY_WARRANTY_DETAILS } from '@baci/shared/storefront/ogabassey-care';
import { describe, expect, it } from 'vitest';
import { buildMerchantTrustProfile } from './build-merchant-trust-profile';

const stalePolicy = {
  return_policy: {
    summary: 'Unused items can be returned within seven days.',
    window_days: 7,
    return_method: 'in_store' as const,
    return_fees: 'free' as const,
  },
  warranty_policy: { summary: 'Manufacturer warranty only for new devices.' },
  shipping_policy: {
    summary:
      'Nationwide delivery; eligible Lagos delivery is free. Other rates are confirmed at checkout.',
    regions: ['Lagos, Nigeria'],
    shipping_fee_type: 'free' as const,
  },
};

describe('owner-approved Ogabassey policies', () => {
  it('publishes the approved 14-day defect return and one-year merchant warranty instead of stale copy', () => {
    const merchant = { slug: 'ogabassey', trust_profile: stalePolicy };
    const profile = buildMerchantTrustProfile(
      merchant,
      'https://ogabassey.com'
    );
    expect(profile.returnPolicy?.windowDays).toBe(14);
    // Approved copy rewritten in #4252 (shared ogabassey-care.ts).
    expect(profile.returnPolicy?.summary).toContain(
      'undisclosed technical defect within 14 days of delivery'
    );
    expect(profile.returnPolicy?.summary).not.toContain('Unused');
    expect(profile.returnPolicy?.returnMethod).toBe('in_store');
    expect(profile.returnPolicy?.returnFees).toBe('free');
    expect(profile.warrantyPolicy?.summary).toContain(
      'one-year Ogabassey store warranty'
    );
    expect(profile.warrantyPolicy?.summary).toContain('manufacturer warranty');
    expect(profile.warrantyPolicy?.summary).not.toBe(
      stalePolicy.warranty_policy.summary
    );
    expect(profile.derivedLinks.warranty).toBe(
      'https://ogabassey.com/warranty'
    );
    expect(profile.shippingPolicy?.regions).toEqual(['NG']);
    expect(profile.shippingPolicy?.shippingFeeType).toBe('calculated');
    expect(profile.shippingPolicy?.handlingDaysMin).toBe(0);
    expect(profile.shippingPolicy?.handlingDaysMax).toBe(1);
    expect(profile.shippingPolicy?.transitDaysMin).toBe(1);
    expect(profile.shippingPolicy?.transitDaysMax).toBe(5);
  });

  it('keeps the screen, liquid and power-surge exclusions in the warranty details copy', () => {
    // #4252 moved the exclusions out of the summary into the details copy
    // shown on the warranty pages; they must not disappear altogether.
    for (const exclusion of [
      'screen',
      'liquid damage',
      'damage caused by a power surge',
    ]) {
      expect(OGABASSEY_WARRANTY_DETAILS).toContain(exclusion);
    }
  });

  it('does not apply Ogabassey business promises to a tenant using the same template or base URL', () => {
    const merchant = {
      slug: 'another-store',
      template_id: 'ogabassey',
      trust_profile: stalePolicy,
    };
    const profile = buildMerchantTrustProfile(
      merchant,
      'https://ogabassey.com'
    );
    expect(profile.returnPolicy?.windowDays).toBe(7);
    expect(profile.warrantyPolicy?.summary).toBe(
      stalePolicy.warranty_policy.summary
    );
    expect(profile.shippingPolicy?.regions).toEqual(['Lagos, Nigeria']);
  });

  it('makes approved policies available without stale persisted policy data', () => {
    const profile = buildMerchantTrustProfile({ slug: 'ogabassey' });
    expect(profile.returnPolicy?.windowDays).toBe(14);
    expect(profile.derivedLinks.returns).toBe('/returns');
    expect(profile.derivedLinks.warranty).toBe('/warranty');
  });
});
