import { beforeEach, describe, expect, it } from 'vitest';
import { resolveOnboardingEntryContext } from './web-onboarding-entry';

describe('resolveOnboardingEntryContext', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('extracts valid category, source, article, and store name tokens and persists them across redirects', () => {
    const initial = resolveOnboardingEntryContext(
      '?source=blog&article=how-to-start-fashion-store&category=fashion&name=Lagos%20Threads'
    );
    expect(initial).toEqual({
      category: 'fashion',
      categoryLabel: expect.any(String),
      source: 'blog',
      article: 'how-to-start-fashion-store',
      businessName: 'Lagos Threads',
    });

    // After OAuth / magic-link callback returns to plain `/onboarding`:
    expect(resolveOnboardingEntryContext('')).toEqual(initial);
  });

  it('supports the ?store= alias and rejects unsafe angle brackets in store name', () => {
    expect(
      resolveOnboardingEntryContext('?store=Ada%27s%20%20Boutique')
    ).toEqual({
      category: null,
      categoryLabel: null,
      source: null,
      article: null,
      businessName: "Ada's Boutique",
    });

    window.sessionStorage.clear();
    expect(
      resolveOnboardingEntryContext('?store=Ada%27s%20%3Cb%3EBoutique%3C/b%3E')
    ).toEqual({
      category: null,
      categoryLabel: null,
      source: null,
      article: null,
      businessName: null,
    });
  });

  it('ignores invalid categories and unsafe query tokens', () => {
    expect(
      resolveOnboardingEntryContext(
        '?category=not-real&source=<script>&article=../../etc/passwd&name=A'
      )
    ).toEqual({
      category: null,
      categoryLabel: null,
      source: null,
      article: null,
      businessName: null,
    });
  });
});
