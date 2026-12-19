import { expect, it, vi } from 'vitest';
import { createRecoveryCatalogTools } from './create-recovery-catalog-tools';

const { search } = vi.hoisted(() => ({
  search: vi.fn().mockResolvedValue({ products: [], total: 0 }),
}));
vi.mock('@/ai/chat-tool-handlers', () => ({
  handleSearchProducts: search,
  handleGetProductDetails: vi.fn(),
}));

it('binds the model on each search instead of forwarding a provider label', async () => {
  const tools = createRecoveryCatalogTools({
    models: ['iphone 13'],
    catalogTenant: { merchantId: 'shop-id' },
  });
  await tools.searchProducts.execute({ query: 'candidate-1' });
  expect(search.mock.calls[0]?.[0]).toMatchObject({ query: 'iphone 13' });
  expect(search.mock.calls[0]?.[1]).toMatchObject({ merchantId: 'shop-id' });
});
