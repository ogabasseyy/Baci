import { describe, expect, it } from 'vitest';
import { buildStorefrontServiceArea } from './build-storefront-service-area';

describe('buildStorefrontServiceArea', () => {
  it('returns Lagos and NG when Ogabassey defaults or resolves to Nigeria', () => {
    expect(buildStorefrontServiceArea(true)).toEqual([
      { '@type': 'City', name: 'Lagos' },
      { '@type': 'Country', name: 'NG' },
    ]);
    expect(buildStorefrontServiceArea(true, ' ng ')).toEqual([
      { '@type': 'City', name: 'Lagos' },
      { '@type': 'Country', name: 'ng' },
    ]);
  });

  it('returns only Country when non-Ogabassey or outside Nigeria', () => {
    expect(buildStorefrontServiceArea(false, null)).toEqual({
      '@type': 'Country',
      name: 'NG',
    });
    expect(buildStorefrontServiceArea(true, 'GH')).toEqual({
      '@type': 'Country',
      name: 'GH',
    });
  });
});
