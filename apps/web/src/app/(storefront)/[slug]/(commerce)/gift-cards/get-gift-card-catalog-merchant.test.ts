import { expect, it, vi } from 'vitest';
import { getGiftCardCatalogMerchant } from './get-gift-card-catalog-merchant';

vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: async () => null,
}));
it('excludes missing merchants', async () => {
  await expect(getGiftCardCatalogMerchant('missing')).resolves.toBeNull();
});
