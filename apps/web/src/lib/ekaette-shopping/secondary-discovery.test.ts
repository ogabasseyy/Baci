import { afterEach, expect, it, vi } from 'vitest';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

const data = vi.hoisted(() => ({
  loadFastCatalogCategories: vi.fn(),
  loadFastCatalogProducts: vi.fn(),
}));
vi.mock('@/app/api/chat/fast-catalog-data', () => data);
const { mock, options, user, plan, orchestrateShoppingTurn } =
  shoppingTurnFixture;
afterEach(() => vi.unstubAllEnvs());
it('performs discovery only inside the approved secondary merchant catalog', async () => {
  const input = options();
  const tenant = {
    ...input.tenant,
    merchantSlug: 'shop-b',
    agenticCheckoutEnabled: false,
    priceNegotiationEnabled: false,
  };
  vi.stubEnv('EKAETTE_DEVICE_MERCHANT_IDS', tenant.merchantId);
  mock.plan.mockResolvedValue({ ...plan, targets: [], intent: 'discover' });
  data.loadFastCatalogCategories.mockResolvedValue([
    { id: 'phones', name: 'Smartphones', slug: 'smartphones' },
  ]);
  data.loadFastCatalogProducts.mockResolvedValue([]);
  const run = () =>
    orchestrateShoppingTurn({
      ...input,
      tenant,
      messages: [user('Show me some phones')],
    });
  expect((await run())?.reply.catalogChecked).toBe(true);
  expect(data.loadFastCatalogProducts).toHaveBeenCalledWith(
    tenant.merchantId,
    expect.objectContaining({ categoryId: 'phones' })
  );
  vi.stubEnv('EKAETTE_DEVICE_MERCHANT_IDS', 'some-other-merchant');
  expect(await run()).toBeNull();
  expect(data.loadFastCatalogProducts).toHaveBeenCalledOnce();
});
