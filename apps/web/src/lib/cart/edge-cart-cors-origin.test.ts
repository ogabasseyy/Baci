import { describe, expect, it } from 'vitest';
import { classifyCartRequestOrigin } from './edge-cart-cors-origin';

describe('classifyCartRequestOrigin', () => {
  it('classifies absent, same-origin, invalid, and cross-origin requests', () => {
    expect(
      classifyCartRequestOrigin(
        new Request('https://api.usebaci.com/api/storefront/cart')
      )
    ).toEqual({ kind: 'none' });

    expect(
      classifyCartRequestOrigin(
        new Request('https://ogabassey.usebaci.com/api/storefront/cart', {
          headers: {
            host: 'ogabassey.usebaci.com',
            origin: 'https://ogabassey.usebaci.com',
          },
        })
      )
    ).toEqual({ kind: 'same-origin' });

    expect(
      classifyCartRequestOrigin(
        new Request('https://api.usebaci.com/api/storefront/cart', {
          headers: { origin: 'null' },
        })
      )
    ).toEqual({ kind: 'invalid' });

    expect(
      classifyCartRequestOrigin(
        new Request('https://api.usebaci.com/api/storefront/cart', {
          headers: {
            host: 'api.usebaci.com',
            origin: 'https://ogabassey.mybaci.store',
          },
        })
      )
    ).toEqual({
      hostname: 'ogabassey.mybaci.store',
      kind: 'cross-origin',
      origin: 'https://ogabassey.mybaci.store',
      port: '',
      protocol: 'https:',
    });
  });
});
