import { describe, expect, it } from 'vitest';
import { hasImeiServicePages } from './has-imei-service-pages';

describe('hasImeiServicePages', () => {
  const merchant = {
    slug: 'ogabassey',
    template_id: 'ogabassey',
    is_published: true,
  };

  it('allows the published Ogabassey storefront', () => {
    expect(hasImeiServicePages(merchant)).toBe(true);
  });

  it.each([
    { ...merchant, slug: 'other-store' },
    { ...merchant, template_id: 'other-template' },
    { ...merchant, template_id: null },
    { ...merchant, is_published: false },
  ])('rejects an ineligible storefront (%j)', (storefront) => {
    expect(hasImeiServicePages(storefront)).toBe(false);
  });
});
