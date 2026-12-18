import { afterEach, expect, it, vi } from 'vitest';
import { catalogOnlyResponse } from './catalog-only-response';

const m = vi.hoisted(() => ({ tenant: vi.fn(), lookup: vi.fn() }));
vi.mock('@/lib/ekaette-shopping/catalog-tenant', () => ({
  resolveCatalogTenant: m.tenant,
}));
vi.mock('./ogabassey-phone-response', () => ({
  tryOgabasseyPhoneResponse: m.lookup,
}));
afterEach(() => vi.unstubAllEnvs());
it('calls the isolated handler only for a verified tenant', async () => {
  const run = () =>
    catalogOnlyResponse(
      new Request('https://shop.example/'),
      [{ role: 'user', content: 'Show me phones' }],
      () => 3000
    );
  vi.stubEnv('EKAETTE_DEVICE_MERCHANT_IDS', 'b');
  m.tenant
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ merchantSlug: 'shop-b' });
  expect(await run()).toBeNull();
  expect(m.lookup).not.toHaveBeenCalled();
  m.lookup.mockResolvedValue(new Response('phone'));
  expect((await run())?.headers.get('x-baci-santa-merchant-slug')).toBe(
    'shop-b'
  );
});
