import { afterEach, describe, expect, it } from 'vitest';
import { warmCartCorsCustomDomains } from './warm-cart-cors-custom-domains';

describe('warmCartCorsCustomDomains', () => {
  afterEach(() => {
    warmCartCorsCustomDomains.clear();
  });

  it('stores positive custom-domain mappings and expires them after the 60s window', () => {
    warmCartCorsCustomDomains.setPositive('ogabassey.com', 'ogabassey', 1_000);
    expect(warmCartCorsCustomDomains.get('ogabassey.com', 60_999)).toEqual({
      hit: true,
      value: 'ogabassey',
    });
    expect(warmCartCorsCustomDomains.get('ogabassey.com', 61_001)).toEqual({
      hit: false,
    });
  });
});
