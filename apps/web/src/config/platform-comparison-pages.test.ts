import { describe, expect, it } from 'vitest';
import {
  getPlatformComparisonPage,
  PLATFORM_COMPARISON_PAGES,
} from './platform-comparison-pages';

describe('platform-comparison-pages', () => {
  it('returns the matching comparison page for every registered slug', () => {
    for (const page of PLATFORM_COMPARISON_PAGES) {
      const resolved = getPlatformComparisonPage(page.slug);
      expect(resolved).toBeDefined();
      expect(resolved?.slug).toBe(page.slug);
      expect(resolved?.competitorName).toBe(page.competitorName);
      expect(resolved?.lastVerified).toBeTruthy();
      expect(resolved?.rows.length).toBeGreaterThan(0);
    }
  });

  it('returns undefined for unknown or empty slugs', () => {
    expect(getPlatformComparisonPage('unknown-platform')).toBeUndefined();
    expect(getPlatformComparisonPage('')).toBeUndefined();
  });
});
