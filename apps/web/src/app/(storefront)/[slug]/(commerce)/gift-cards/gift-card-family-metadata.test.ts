import { expect, it, vi } from 'vitest';
import { giftCardFamilyMetadata } from './gift-card-family-metadata';

vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: async () => null,
}));
it('rejects a missing store', async () => {
  await expect(
    giftCardFamilyMetadata({
      params: Promise.resolve({ slug: 'missing', familySlug: 'xbox' }),
      searchParams: Promise.resolve({}),
    })
  ).rejects.toThrow();
});
