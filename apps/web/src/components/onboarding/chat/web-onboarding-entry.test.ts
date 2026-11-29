import { beforeEach, describe, expect, it } from 'vitest';
import { resolveOnboardingEntryContext } from './web-onboarding-entry';

describe('resolveOnboardingEntryContext', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('extracts valid category, source, and article tokens and persists them across redirects', () => {
    const initial = resolveOnboardingEntryContext(
      '?source=blog&article=how-to-start-fashion-store&category=fashion'
    );
    expect(initial).toEqual({
      category: 'fashion',
      categoryLabel: expect.any(String),
      source: 'blog',
      article: 'how-to-start-fashion-store',
    });

    // After OAuth / magic-link callback returns to plain `/onboarding`:
    expect(resolveOnboardingEntryContext('')).toEqual(initial);
  });

  it('ignores invalid categories and unsafe query tokens', () => {
    expect(
      resolveOnboardingEntryContext(
        '?category=not-real&source=<script>&article=../../etc/passwd'
      )
    ).toEqual({
      category: null,
      categoryLabel: null,
      source: null,
      article: null,
    });
  });
});
