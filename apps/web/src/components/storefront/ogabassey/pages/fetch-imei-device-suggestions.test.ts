import { afterEach, expect, it, vi } from 'vitest';
import { fetchDeviceSuggestions } from './fetch-imei-device-suggestions';
afterEach(() => vi.unstubAllGlobals());
it('keeps suggestion request failures optional', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  expect(await fetchDeviceSuggestions('phone', 'merchant-id')).toBeNull();
});
it('requests the merchant-scoped compact catalogue and reads its actual products envelope', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue({
      ok: true,
      json: async () => ({
        products: [
          {
            id: 'p',
            name: 'Phone',
            image: 'phone.jpg',
            category: 'Phones',
            secret: 'unused',
          },
        ],
      }),
    });
  vi.stubGlobal('fetch', fetch);
  const controller = new AbortController();
  expect(
    await fetchDeviceSuggestions(
      'phone & tablet',
      'merchant-id',
      controller.signal
    )
  ).toEqual([
    { id: 'p', name: 'Phone', image: 'phone.jpg', category: 'Phones' },
  ]);
  expect(fetch).toHaveBeenCalledWith(
    '/api/storefront/products?merchant_id=merchant-id&q=phone%20%26%20tablet&limit=5&compact=true',
    { signal: controller.signal }
  );
});
it('ignores malformed suggestions rather than casting unknown data into UI props', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        products: [
          { id: null, name: 123 },
          { id: 'p', name: 'Phone', image: null },
        ],
      }),
    })
  );
  expect(await fetchDeviceSuggestions('phone', 'merchant-id')).toEqual([
    { id: 'p', name: 'Phone', image: undefined, category: undefined },
  ]);
});
