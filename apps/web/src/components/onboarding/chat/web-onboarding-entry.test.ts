import { DEFAULT_BRAND_COLORS } from '@baci/shared/onboarding-chat';
import { describe, expect, it } from 'vitest';
import {
  applyPreselectedCategorySkip,
  buildEntryWelcomeMessage,
  parseOnboardingEntryContext,
} from './web-onboarding-entry';

describe('parseOnboardingEntryContext', () => {
  it('extracts valid category, source, and article tokens from query string', () => {
    expect(
      parseOnboardingEntryContext(
        '?source=blog&article=how-to-start-fashion-store&category=fashion'
      )
    ).toEqual({
      category: 'fashion',
      categoryLabel: expect.any(String),
      source: 'blog',
      article: 'how-to-start-fashion-store',
    });
  });

  it('ignores invalid categories and unsafe query tokens', () => {
    expect(
      parseOnboardingEntryContext(
        '?category=not-real&source=<script>&article=../../etc/passwd'
      )
    ).toEqual({
      category: null,
      categoryLabel: null,
      source: null,
      article: null,
    });
  });

  it('tailors welcome copy and skips business_type when category is preselected', () => {
    const entry = parseOnboardingEntryContext('?category=fashion&source=blog');
    expect(buildEntryWelcomeMessage(entry)).toContain(
      entry.categoryLabel ?? ''
    );

    const skipped = applyPreselectedCategorySkip(
      {
        nextStep: 'business_type',
        messages: [
          { role: 'user', text: 'Skip for now' },
          { role: 'assistant', text: 'What kind of products do you sell?' },
        ],
      },
      {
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
      },
      entry.categoryLabel
    );

    expect(skipped.nextStep).toBe('business_name');
    expect(skipped.messages?.at(-1)?.text).toContain('name your');
  });
});
