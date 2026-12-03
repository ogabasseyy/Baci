import { describe, expect, it } from 'vitest';
import { sanitizeOnboardingStoreName } from './sanitize-onboarding-store-name';

describe('sanitizeOnboardingStoreName', () => {
  it('normalizes internal and surrounding whitespace for valid store names', () => {
    expect(sanitizeOnboardingStoreName('  Lagos   Threads  ')).toBe(
      'Lagos Threads'
    );
    expect(sanitizeOnboardingStoreName("Ada's & Co. Boutique")).toBe(
      "Ada's & Co. Boutique"
    );
    expect(sanitizeOnboardingStoreName('My Data: Lagos Fashion')).toBe(
      'My Data: Lagos Fashion'
    );
  });

  it('enforces the 2 to 60 character length boundary', () => {
    expect(sanitizeOnboardingStoreName(null)).toBeNull();
    expect(sanitizeOnboardingStoreName(undefined)).toBeNull();
    expect(sanitizeOnboardingStoreName('   ')).toBeNull();
    expect(sanitizeOnboardingStoreName('A')).toBeNull();
    expect(sanitizeOnboardingStoreName('AB')).toBe('AB');

    const sixtyChars = 'A'.repeat(60);
    expect(sanitizeOnboardingStoreName(sixtyChars)).toBe(sixtyChars);
    expect(sanitizeOnboardingStoreName('A'.repeat(61))).toBeNull();
  });

  it('rejects control characters, forbidden punctuation, and leading protocol schemes', () => {
    expect(sanitizeOnboardingStoreName('Lagos\nThreads')).toBeNull();
    expect(sanitizeOnboardingStoreName('Lagos\x00Threads')).toBeNull();
    expect(sanitizeOnboardingStoreName('<b>Boutique</b>')).toBeNull();
    expect(sanitizeOnboardingStoreName('Store `name`')).toBeNull();
    expect(sanitizeOnboardingStoreName('Store {name}')).toBeNull();
    expect(sanitizeOnboardingStoreName('Store \\name')).toBeNull();
    expect(sanitizeOnboardingStoreName('javascript:alert(1)')).toBeNull();
    expect(sanitizeOnboardingStoreName('DATA :text/html,hi')).toBeNull();
    expect(sanitizeOnboardingStoreName('vbscript:msgbox(1)')).toBeNull();
  });
});
