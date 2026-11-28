import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockNotFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});
const mockGetStorefrontShellSnapshotBase = vi.fn();
const mockGetStorefrontShellSnapshot = vi.fn();
const mockGetRequestScopedMerchant = vi.fn();
const mockGetStorefrontNavigationCategories = vi.fn();
const mockIsValidMerchantIdentifier = vi.fn<(value: string) => boolean>(
  () => true
);
const mockResolveOgabasseyHomeHeroShell = vi.fn();
const mockIsStorefrontHomeRequest = vi.fn(() => false);
const mockClearSettledCanonicalOgabasseyHomeState = vi.fn();
const mockGetSettledCanonicalOgabasseyHomeStateBox = vi.fn<
  (...args: unknown[]) => unknown
>(() => null);
const mockRecordSettledCanonicalOgabasseyHomeState = vi.fn();
const mockSettleCanonicalOgabasseyHomeMerchant = vi.fn();
const mockResolveStorefrontAppearance = vi.fn<
  (slug: string) => {
    mode: 'light' | 'dark' | 'system';
    variant: 'default' | 'ogabassey';
  }
>(() => ({
  mode: 'light',
  variant: 'default',
}));

vi.mock('next/navigation', () => ({
  notFound: () => mockNotFound(),
}));
vi.mock('./storefront-shell-snapshot', () => ({
  getStorefrontShellSnapshotBase: (...args: unknown[]) =>
    mockGetStorefrontShellSnapshotBase(...args),
  getStorefrontShellSnapshot: (...args: unknown[]) =>
    mockGetStorefrontShellSnapshot(...args),
}));
vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: (...args: unknown[]) =>
    mockGetRequestScopedMerchant(...args),
}));
vi.mock('@/lib/cached-categories', () => ({
  getStorefrontNavigationCategories: (...args: unknown[]) =>
    mockGetStorefrontNavigationCategories(...args),
}));
vi.mock('@/lib/validation', () => ({
  isValidMerchantIdentifier: (value: string) =>
    mockIsValidMerchantIdentifier(value),
}));
vi.mock('@/app/(storefront)/ogabassey/ogabassey-home-hero-shell-data', () => ({
  resolveOgabasseyHomeHeroShell: () => mockResolveOgabasseyHomeHeroShell(),
}));
vi.mock('@/app/(storefront)/ogabassey/ogabassey-home-settled-state', () => ({
  clearSettledCanonicalOgabasseyHomeState: () =>
    mockClearSettledCanonicalOgabasseyHomeState(),
  getSettledCanonicalOgabasseyHomeStateBox: (...args: unknown[]) =>
    mockGetSettledCanonicalOgabasseyHomeStateBox(...args),
  isStorefrontHomeRequest: () => mockIsStorefrontHomeRequest(),
  recordSettledCanonicalOgabasseyHomeState: (...args: unknown[]) =>
    mockRecordSettledCanonicalOgabasseyHomeState(...args),
  settleCanonicalOgabasseyHomeMerchant: (...args: unknown[]) =>
    mockSettleCanonicalOgabasseyHomeMerchant(...args),
}));
vi.mock('@/components/storefront/storefront-appearance', () => ({
  resolveStorefrontAppearance: (slug: string) =>
    mockResolveStorefrontAppearance(slug),
}));

import {
  createStorefrontLayoutBaseResolver,
  resolveStorefrontLayoutTenant,
} from './storefront-layout-tenant';

const baseSnapshotMerchant = {
  id: 'merchant-1',
  user_id: '',
  business_name: 'Gadget Hub',
  business_type: 'electronics',
  slug: 'gadget-hub',
  template_id: 'ogabassey',
  is_published: true,
};

const baseResolution = {
  merchant: baseSnapshotMerchant,
  routingMode: 'path' as const,
  basePath: '/gadget-hub',
};

const fullSnapshot = {
  ...baseResolution,
  navigationCategories: [{ name: 'Phones', slug: 'phones' }],
};

describe('storefront-layout-tenant', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    mockIsValidMerchantIdentifier.mockReturnValue(true);
    mockIsStorefrontHomeRequest.mockReturnValue(false);
    mockGetSettledCanonicalOgabasseyHomeStateBox.mockReturnValue(null);
    mockResolveStorefrontAppearance.mockReturnValue({
      mode: 'light',
      variant: 'default',
    });
  });

  it('memoizes createStorefrontLayoutBaseResolver across calls and flags invalid slugs', async () => {
    mockGetStorefrontShellSnapshotBase.mockResolvedValue(baseResolution);
    const resolveValid = createStorefrontLayoutBaseResolver(
      Promise.resolve({ slug: 'gadget-hub' })
    );

    const [first, second] = await Promise.all([resolveValid(), resolveValid()]);
    expect(first).toEqual({
      valid: true,
      slug: 'gadget-hub',
      shellSnapshotBase: baseResolution,
    });
    expect(second).toBe(first);
    expect(mockGetStorefrontShellSnapshotBase).toHaveBeenCalledTimes(1);

    mockIsValidMerchantIdentifier.mockReturnValue(false);
    const resolveInvalid = createStorefrontLayoutBaseResolver(
      Promise.resolve({ slug: 'bad/slug' })
    );
    expect(await resolveInvalid()).toEqual({
      valid: false,
      slug: 'bad/slug',
      shellSnapshotBase: null,
    });
  });

  it('calls notFound when the identifier is invalid or snapshot resolution returns null', async () => {
    mockIsValidMerchantIdentifier.mockReturnValue(false);
    await expect(
      resolveStorefrontLayoutTenant(Promise.resolve({ slug: 'invalid!' }))
    ).rejects.toThrow('NEXT_NOT_FOUND');

    mockIsValidMerchantIdentifier.mockReturnValue(true);
    mockGetStorefrontShellSnapshotBase.mockResolvedValue(null);
    await expect(
      resolveStorefrontLayoutTenant(Promise.resolve({ slug: 'missing' }))
    ).rejects.toThrow('NEXT_NOT_FOUND');

    mockGetStorefrontShellSnapshotBase.mockResolvedValue(baseResolution);
    mockGetStorefrontShellSnapshot.mockResolvedValue(null);
    await expect(
      resolveStorefrontLayoutTenant(Promise.resolve({ slug: 'gadget-hub' }))
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('returns unpublished resolution outside development without loading full snapshot', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    mockGetStorefrontShellSnapshotBase.mockResolvedValue({
      ...baseResolution,
      merchant: {
        ...baseSnapshotMerchant,
        business_name: 'Draft Hub',
        is_published: false,
      },
    });

    const result = await resolveStorefrontLayoutTenant(
      Promise.resolve({ slug: 'draft-hub' })
    );

    expect(result).toEqual({
      kind: 'unpublished',
      appearance: { mode: 'light', variant: 'default' },
      businessName: 'Draft Hub',
    });
    expect(mockGetStorefrontShellSnapshot).not.toHaveBeenCalled();
  });

  it('renders unpublished tenants in development and clears settled home state for non-home routes', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    mockGetStorefrontShellSnapshotBase.mockResolvedValue({
      ...baseResolution,
      merchant: { ...baseSnapshotMerchant, is_published: false },
    });
    mockGetStorefrontShellSnapshot.mockResolvedValue(fullSnapshot);

    const result = await resolveStorefrontLayoutTenant(
      Promise.resolve({ slug: 'gadget-hub' })
    );

    expect(result).toEqual({
      kind: 'ready',
      appearance: { mode: 'light', variant: 'default' },
      shellSnapshot: fullSnapshot,
    });
    expect(mockClearSettledCanonicalOgabasseyHomeState).toHaveBeenCalledTimes(
      1
    );
  });

  it('records settled canonical OgaBassey home state when handling canonical home requests', async () => {
    const box = { marker: true };
    const heroShell = { slides: [] };
    const settledMerchant = { id: 'merchant-1', slug: 'ogabassey' };
    const params = Promise.resolve({ slug: 'ogabassey.com' });
    mockIsStorefrontHomeRequest.mockReturnValue(true);
    mockGetSettledCanonicalOgabasseyHomeStateBox.mockReturnValue(box);
    mockResolveOgabasseyHomeHeroShell.mockResolvedValue(heroShell);
    mockSettleCanonicalOgabasseyHomeMerchant.mockResolvedValue(settledMerchant);
    mockGetStorefrontNavigationCategories.mockResolvedValue([]);
    mockGetStorefrontShellSnapshotBase.mockResolvedValue(baseResolution);
    mockGetStorefrontShellSnapshot.mockResolvedValue(fullSnapshot);

    const result = await resolveStorefrontLayoutTenant(params);

    expect(result.kind).toBe('ready');
    expect(mockRecordSettledCanonicalOgabasseyHomeState).toHaveBeenCalledWith({
      box,
      heroShell,
      merchant: settledMerchant,
      params,
      shareAcrossRequestTree: true,
      slug: 'ogabassey.com',
    });
  });
});
