import { DEFAULT_BRAND_COLORS } from '@baci/shared/onboarding-chat';
import { describe, expect, it } from 'vitest';
import { applyPreselectedCategorySkip } from './apply-preselected-category-skip';

const BASE_DATA = {
  firstName: 'Ada',
  lastName: 'Okafor',
  phone: '',
  businessName: '',
  businessType: 'fashion',
  otherBusinessType: '',
  country: 'NG',
  slug: '',
  slugIsCustom: false,
  logoUrl: '',
  brandColors: DEFAULT_BRAND_COLORS,
};

describe('applyPreselectedCategorySkip', () => {
  it('advances directly to business_name when businessType is preselected', () => {
    const skipped = applyPreselectedCategorySkip(
      {
        nextStep: 'business_type',
        messages: [
          { role: 'user', text: 'Skip for now' },
          { role: 'assistant', text: 'What kind of products do you sell?' },
        ],
      },
      BASE_DATA,
      'Fashion & Apparel'
    );

    expect(skipped.nextStep).toBe('business_name');
    expect(skipped.messages?.at(-1)?.text).toContain('Fashion & Apparel');
  });

  it('returns the original transition unchanged when no category is preselected', () => {
    const original = {
      nextStep: 'business_type' as const,
      messages: [
        {
          role: 'assistant' as const,
          text: 'What kind of products do you sell?',
        },
      ],
    };

    expect(
      applyPreselectedCategorySkip(
        original,
        { ...BASE_DATA, businessType: '' },
        null
      )
    ).toBe(original);
  });

  it('skips both business_type and business_name when category and store name are preselected', () => {
    const skipped = applyPreselectedCategorySkip(
      {
        nextStep: 'business_type',
        messages: [
          { role: 'assistant', text: 'What kind of products do you sell?' },
        ],
      },
      BASE_DATA,
      'Fashion & Apparel',
      'Lagos Threads'
    );

    expect(skipped.nextStep).toBe('logo');
    expect(skipped.nextData).toEqual({
      businessName: 'Lagos Threads',
      slug: 'lagos-threads',
      slugIsCustom: false,
    });
    expect(skipped.messages?.at(-1)?.text).toContain('Lagos Threads');
  });

  it('does not skip business_name when editing an existing store name', () => {
    const original = {
      nextStep: 'business_name' as const,
      messages: [
        { role: 'assistant' as const, text: 'What is your new store name?' },
      ],
    };

    expect(
      applyPreselectedCategorySkip(
        original,
        { ...BASE_DATA, businessName: 'Lagos Threads' },
        'Fashion & Apparel',
        'Lagos Threads'
      )
    ).toBe(original);
  });
});
