import { beforeEach, describe, expect, it } from 'vitest';
import { resolveOnboardingEntryContext } from './web-onboarding-entry';

describe('resolveOnboardingEntryContext', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('extracts valid category, source, article, and store name and persists them across redirects', () => {
    const initial = resolveOnboardingEntryContext(
      '?source=blog&article=how-to-start-fashion-store&category=fashion&name=Lagos%20Threads'
    );
    expect(initial).toEqual({
      category: 'fashion',
      categoryLabel: expect.any(String),
      source: 'blog',
      article: 'how-to-start-fashion-store',
      storeName: 'Lagos Threads',
    });

    // After OAuth / magic-link callback returns to plain `/onboarding`:
    expect(resolveOnboardingEntryContext('')).toEqual(initial);
  });

  it('ignores invalid categories, unsafe query tokens, and too-short store names', () => {
    expect(
      resolveOnboardingEntryContext(
        '?category=not-real&source=<script>&article=../../etc/passwd&name=A'
      )
    ).toEqual({
      category: null,
      categoryLabel: null,
      source: null,
      article: null,
      storeName: null,
    });
  });

  it('sanitizes control characters and angle brackets out of store names', () => {
    expect(
      resolveOnboardingEntryContext('?name=%3Cscript%3E%20Zara%20%20Studio')
        .storeName
    ).toBe('script Zara Studio');
  });
});
