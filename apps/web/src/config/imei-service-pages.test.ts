import { describe, expect, it } from 'vitest';
import { IMEI_SERVICE_PAGES } from './imei-service-pages';

describe('IMEI service pages', () => {
  it('maps each public page to its matching checker tier', () => {
    expect(IMEI_SERVICE_PAGES.map(({ slug, tier }) => [slug, tier])).toEqual([
      ['sim-lock', 'simLock'],
      ['blacklist', 'blacklist'],
      ['phone-model', 'basic'],
      ['icloud', 'icloud'],
      ['samsung', 'samsung'],
      ['tecno-infinix-itel', 'transsion'],
    ]);
  });

  it.each(IMEI_SERVICE_PAGES)('provides complete copy for $slug', (page) => {
    for (const section of [
      page.title,
      page.description,
      page.result,
      page.limitation,
    ]) {
      expect(section.trim()).not.toBe('');
    }
  });
});
