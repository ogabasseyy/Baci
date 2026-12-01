import { describe, expect, it } from 'vitest';
import { finalizeCartCorsResponse } from './finalize-cart-cors-response';

describe('finalizeCartCorsResponse', () => {
  it('appends Vary: Origin and strips Set-Cookie on verified cross-origin responses without credentials', () => {
    const res = new Response(JSON.stringify({ ok: true }), {
      headers: {
        'Set-Cookie': 'baci-cart-1=secret; HttpOnly',
        Vary: 'Accept-Encoding',
      },
    });
    finalizeCartCorsResponse(res, 'https://ogabassey.mybaci.store');
    expect(res.headers.get('access-control-allow-origin')).toBe(
      'https://ogabassey.mybaci.store'
    );
    expect(res.headers.get('access-control-allow-credentials')).toBeNull();
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(res.headers.get('vary')).toBe('Accept-Encoding, Origin');
  });
});
