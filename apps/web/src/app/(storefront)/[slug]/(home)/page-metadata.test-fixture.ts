import { vi } from 'vitest';

const mockResolveOgabasseyHomeHeroShell = vi.hoisted(() =>
  vi.fn(() => Promise.resolve(null))
);
const mockGetStorefrontNavigationCategories = vi.hoisted(() =>
  vi.fn(
    async (_merchantId: string) => [] as Array<{ name: string; slug: string }>
  )
);

vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: vi.fn(),
}));

vi.mock('@/lib/cached-categories', () => ({
  getStorefrontNavigationCategories: (merchantId: string) =>
    mockGetStorefrontNavigationCategories(merchantId),
}));

vi.mock('@/app/(storefront)/ogabassey/ogabassey-home-hero-shell-data', () => ({
  resolveOgabasseyHomeHeroShell: () => mockResolveOgabasseyHomeHeroShell(),
}));

vi.mock('@/lib/validation', () => ({
  isValidMerchantIdentifier: () => true,
}));

const baseMerchant = {
  id: 'merchant-1',
  slug: 'ogabassey',
  custom_domain: 'ogabassey.com',
  business_name: 'Ogabassey',
  site_title: 'Ogabassey - Official Online Store',
  site_tagline: '',
  site_description: '',
  business_type: 'electronics',
  logo_url: 'https://cdn.example.com/logo.svg',
  social_media: {},
  country: 'NG',
  is_published: true,
};

const { getRequestScopedMerchant } = await import('@/lib/cached-data');
const { generateMetadata } = await import('./page');

function resetMetadataMocks() {
  mockResolveOgabasseyHomeHeroShell.mockClear();
  mockGetStorefrontNavigationCategories.mockReset();
  mockGetStorefrontNavigationCategories.mockResolvedValue([]);
  vi.mocked(getRequestScopedMerchant).mockReset();
  vi.mocked(getRequestScopedMerchant).mockResolvedValue(
    baseMerchant as unknown as Awaited<
      ReturnType<typeof getRequestScopedMerchant>
    >
  );
}

export {
  baseMerchant,
  generateMetadata,
  getRequestScopedMerchant,
  mockGetStorefrontNavigationCategories,
  mockResolveOgabasseyHomeHeroShell,
  resetMetadataMocks,
};
