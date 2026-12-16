import { expect, it, vi } from 'vitest';
import { resolveCatalogPage } from './resolve-catalog-page';

vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: async () => null,
}));
it('rejects unknown families', async () => {
  await expect(
    resolveCatalogPage(
      Promise.resolve({ slug: 'ogabassey', familySlug: 'unknown' })
    )
  ).rejects.toThrow();
});
