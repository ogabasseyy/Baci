import { describe, expect, it } from 'vitest';
import { readCartJsonBody, readCartProofFromRequest } from './request-context';

describe('readCartJsonBody', () => {
  it('parses JSON bodies and treats empty bodies as empty objects', async () => {
    const withBody = new Request('https://usebaci.com/api/x', {
      body: JSON.stringify({ merchantSlug: 'ogabassey' }),
      method: 'POST',
    });
    expect(await readCartJsonBody(withBody)).toEqual({
      body: { merchantSlug: 'ogabassey' },
      ok: true,
    });

    const empty = new Request('https://usebaci.com/api/x', { method: 'POST' });
    expect(await readCartJsonBody(empty)).toEqual({ body: {}, ok: true });
  });

  it('rejects bodies beyond the cart byte cap without parsing them', async () => {
    const oversized = new Request('https://usebaci.com/api/x', {
      body: JSON.stringify({ blob: 'x'.repeat(70 * 1024) }),
      method: 'POST',
    });

    expect(await readCartJsonBody(oversized)).toEqual({ ok: false });
  });

  it('caps the null-body text() fallback at the same byte limit', async () => {
    // Runtimes without a body stream expose only text(); an oversized
    // payload must fail there too, before JSON parsing.
    const oversized = {
      body: null,
      headers: new Headers(),
      text: async () => JSON.stringify({ blob: 'x'.repeat(70 * 1024) }),
    } as unknown as Request;
    expect(await readCartJsonBody(oversized)).toEqual({ ok: false });

    const small = {
      body: null,
      headers: new Headers(),
      text: async () => JSON.stringify({ merchantSlug: 'ogabassey' }),
    } as unknown as Request;
    expect(await readCartJsonBody(small)).toEqual({
      body: { merchantSlug: 'ogabassey' },
      ok: true,
    });
  });

  it('rejects malformed JSON without throwing', async () => {
    const request = new Request('https://usebaci.com/api/x', {
      body: '{"merchantSlug":',
      method: 'POST',
    });

    expect(await readCartJsonBody(request)).toEqual({ ok: false });
  });
});

describe('readCartProofFromRequest', () => {
  it('reads the merchant-namespaced cookie by default', () => {
    const request = new Request('https://usebaci.com/api/x', {
      headers: {
        cookie:
          'baci-cart-11111111-1111-4111-8111-111111111111=cp1.cookie.signature',
      },
    });

    expect(
      readCartProofFromRequest(
        request,
        'baci-cart-11111111-1111-4111-8111-111111111111'
      )
    ).toBe('cp1.cookie.signature');
  });

  it('prefers a native cart Bearer proof over cookies', () => {
    const request = new Request('https://usebaci.com/api/x', {
      headers: {
        authorization: 'Bearer cp1.native.signature',
        cookie:
          'baci-cart-11111111-1111-4111-8111-111111111111=cp1.cookie.signature',
      },
    });

    expect(
      readCartProofFromRequest(
        request,
        'baci-cart-11111111-1111-4111-8111-111111111111'
      )
    ).toBe('cp1.native.signature');
  });

  it('ignores non-cart Bearer [REDACTED] and falls back to cookies', () => {
    const request = new Request('https://usebaci.com/api/x', {
      headers: {
        authorization: ['Bearer', 'opaque-non-cart-token-137'].join(' '),
        cookie:
          'baci-cart-11111111-1111-4111-8111-111111111111=cp1.cookie.signature',
      },
    });

    expect(
      readCartProofFromRequest(
        request,
        'baci-cart-11111111-1111-4111-8111-111111111111'
      )
    ).toBe('cp1.cookie.signature');
  });

  it('returns null when neither transport carries a cart proof', () => {
    const request = new Request('https://usebaci.com/api/x', {
      headers: {
        authorization: ['Bearer', 'opaque-non-cart-token-153'].join(' '),
      },
    });

    expect(
      readCartProofFromRequest(
        request,
        'baci-cart-11111111-1111-4111-8111-111111111111'
      )
    ).toBeNull();
  });
});
