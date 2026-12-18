import { describe, expect, it } from 'vitest';
import {
  getPlatformVerticalPage,
  PLATFORM_VERTICAL_PAGES,
} from './platform-vertical-pages';

describe('platform-vertical-pages', () => {
  it('returns the matching vertical page for every registered slug', () => {
    for (const page of PLATFORM_VERTICAL_PAGES) {
      const resolved = getPlatformVerticalPage(page.slug);
      expect(resolved).toBeDefined();
      expect(resolved?.slug).toBe(page.slug);
      expect(resolved?.businessTypeId).toBeTruthy();
      expect(resolved?.faqs.length).toBeGreaterThan(0);
    }
  });

  it('returns undefined for unknown or empty slugs', () => {
    expect(getPlatformVerticalPage('unknown-vertical')).toBeUndefined();
    expect(getPlatformVerticalPage('')).toBeUndefined();
  });
});
