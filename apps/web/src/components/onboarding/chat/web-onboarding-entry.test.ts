import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildOnboardingEntryQueryString,
  clearStoredOnboardingEntry,
  resolveOnboardingEntryContext,
} from './web-onboarding-entry';

describe('resolveOnboardingEntryContext', () => {
  beforeEach(() => {
    clearStoredOnboardingEntry();
  });

  it('extracts valid category, source, article, and store name tokens and persists them across cross-tab redirects', () => {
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

    // After OAuth callback returns to plain `/onboarding`:
    expect(resolveOnboardingEntryContext('')).toEqual(initial);

    // After magic-link opens `/onboarding?fromMagicLink=true` in a new tab (empty sessionStorage):
    window.sessionStorage.clear();
    expect(resolveOnboardingEntryContext('?fromMagicLink=true')).toEqual(
      initial
    );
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

    clearStoredOnboardingEntry();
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

  it('ignores invalid categories and unsafe query tokens and clears stale storage on explicit invalid params', () => {
    resolveOnboardingEntryContext('?name=Lagos%20Threads&category=fashion');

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

    // Stale storage was cleared when explicit invalid params were supplied:
    expect(resolveOnboardingEntryContext('')).toEqual({
      category: null,
      categoryLabel: null,
      source: null,
      article: null,
      businessName: null,
    });
  });

  it('rejects protocol-like store names and serializes sanitized entry context for cross-tab redirects', () => {
    expect(resolveOnboardingEntryContext('?name=javascript:alert(1)')).toEqual({
      category: null,
      categoryLabel: null,
      source: null,
      article: null,
      businessName: null,
    });

    const entry = resolveOnboardingEntryContext(
      '?source=blog&article=fashion-guide&category=fashion&name=Lagos%20Threads'
    );
    expect(buildOnboardingEntryQueryString(entry)).toBe(
      'source=blog&article=fashion-guide&category=fashion&name=Lagos+Threads'
    );

    clearStoredOnboardingEntry();
    expect(resolveOnboardingEntryContext('')).toEqual({
      category: null,
      categoryLabel: null,
      source: null,
      article: null,
      businessName: null,
    });
  });

  it('does not throw when browser storage getters throw SecurityError', () => {
    const sessionDescriptor = Object.getOwnPropertyDescriptor(
      window,
      'sessionStorage'
    );
    const localDescriptor = Object.getOwnPropertyDescriptor(
      window,
      'localStorage'
    );
    const throwSecurityError = () => {
      throw new DOMException('Blocked', 'SecurityError');
    };
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get: throwSecurityError,
    });
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get: throwSecurityError,
    });
    try {
      expect(
        resolveOnboardingEntryContext('?source=blog&name=Lagos%20Threads')
      ).toEqual({
        category: null,
        categoryLabel: null,
        source: 'blog',
        article: null,
        businessName: 'Lagos Threads',
      });
      expect(resolveOnboardingEntryContext('')).toEqual({
        category: null,
        categoryLabel: null,
        source: null,
        article: null,
        businessName: null,
      });
      expect(() => clearStoredOnboardingEntry()).not.toThrow();
    } finally {
      if (sessionDescriptor) {
        Object.defineProperty(window, 'sessionStorage', sessionDescriptor);
      }
      if (localDescriptor) {
        Object.defineProperty(window, 'localStorage', localDescriptor);
      }
    }
  });
});
