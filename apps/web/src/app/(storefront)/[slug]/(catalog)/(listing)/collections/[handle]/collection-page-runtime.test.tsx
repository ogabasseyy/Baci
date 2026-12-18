import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import {
  loadCollectionPage,
  ResolvedCollectionPage,
} from './collection-page-runtime';

const mockNotFound = vi.fn<() => never>(() => {
  throw new Error('NEXT_NOT_FOUND');
});
const mockGetRequestScopedMerchant = vi.fn();
const mockLoadPublishedExperience = vi.fn();
const mockResolveExperienceBoundary = vi.fn();
const mockResolveExperienceRoute = vi.fn();
const mockIsStorefrontUnpublished = vi.fn();
const mockIsValidMerchantIdentifier = vi.fn();

vi.mock('next/navigation', () => ({
  notFound: () => mockNotFound(),
}));

vi.mock(
  '@/components/storefront/experience/experience-server-boundary',
  () => ({
    ExperienceServerBoundary: ({
      merchant,
      path,
      fallback,
    }: {
      merchant: { id: string };
      path: string;
      fallback: React.ReactNode;
    }) => (
      <div
        data-testid="experience-server-boundary"
        data-merchant-id={merchant.id}
        data-path={path}
      >
        {fallback}
      </div>
    ),
  })
);

vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: (slug: string) =>
    mockGetRequestScopedMerchant(slug),
}));

vi.mock('@/lib/experience/published-manifest', () => ({
  loadPublishedExperience: (merchant: unknown) =>
    mockLoadPublishedExperience(merchant),
}));

vi.mock('@/lib/experience/route-data-revision', () => ({
  resolveExperienceBoundary: (merchant: unknown, path: string) =>
    mockResolveExperienceBoundary(merchant, path),
}));

vi.mock('@/lib/experience/route-ownership', () => ({
  resolveExperienceRoute: (routes: unknown, path: string) =>
    mockResolveExperienceRoute(routes, path),
}));

vi.mock('@/lib/storefront-published', () => ({
  isStorefrontUnpublished: (merchant: unknown) =>
    mockIsStorefrontUnpublished(merchant),
}));

vi.mock('@/lib/validation', () => ({
  isValidMerchantIdentifier: (slug: string) =>
    mockIsValidMerchantIdentifier(slug),
}));

describe('collection-page-runtime', () => {
  const baseMerchant = {
    id: 'merchant-1',
    slug: 'acme',
    template_id: 'default',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockIsValidMerchantIdentifier.mockReturnValue(true);
    mockGetRequestScopedMerchant.mockResolvedValue(baseMerchant);
    mockIsStorefrontUnpublished.mockReturnValue(false);
    mockLoadPublishedExperience.mockResolvedValue({
      routes: [{ path: '/collections/phones', view: 'collection' }],
    });
    mockResolveExperienceRoute.mockReturnValue({ path: '/collections/phones' });
    mockResolveExperienceBoundary.mockResolvedValue({
      title: 'Phones Collection',
    });
  });

  it('loads collection page data when merchant, route, and boundary are valid', async () => {
    const result = await loadCollectionPage(
      Promise.resolve({ slug: 'acme', handle: 'phones-2026' })
    );

    expect(result).toEqual({
      merchant: baseMerchant,
      path: '/collections/phones-2026',
      boundary: { title: 'Phones Collection' },
    });
    expect(mockNotFound).not.toHaveBeenCalled();
  });

  it('calls notFound for invalid merchant slug or invalid handle', async () => {
    mockIsValidMerchantIdentifier.mockReturnValue(false);
    await expect(
      loadCollectionPage(
        Promise.resolve({ slug: 'bad slug', handle: 'phones' })
      )
    ).rejects.toThrow('NEXT_NOT_FOUND');

    mockIsValidMerchantIdentifier.mockReturnValue(true);
    await expect(
      loadCollectionPage(
        Promise.resolve({ slug: 'acme', handle: 'Bad_Handle!' })
      )
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('calls notFound when merchant is missing or unpublished', async () => {
    mockGetRequestScopedMerchant.mockResolvedValueOnce(null);
    await expect(
      loadCollectionPage(Promise.resolve({ slug: 'acme', handle: 'phones' }))
    ).rejects.toThrow('NEXT_NOT_FOUND');

    mockGetRequestScopedMerchant.mockResolvedValueOnce(baseMerchant);
    mockIsStorefrontUnpublished.mockReturnValueOnce(true);
    await expect(
      loadCollectionPage(Promise.resolve({ slug: 'acme', handle: 'phones' }))
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('calls notFound when manifest, route ownership, or boundary is missing', async () => {
    mockLoadPublishedExperience.mockResolvedValueOnce(null);
    await expect(
      loadCollectionPage(Promise.resolve({ slug: 'acme', handle: 'phones' }))
    ).rejects.toThrow('NEXT_NOT_FOUND');

    mockResolveExperienceRoute.mockReturnValueOnce(null);
    await expect(
      loadCollectionPage(Promise.resolve({ slug: 'acme', handle: 'phones' }))
    ).rejects.toThrow('NEXT_NOT_FOUND');

    mockResolveExperienceBoundary.mockResolvedValueOnce(null);
    await expect(
      loadCollectionPage(Promise.resolve({ slug: 'acme', handle: 'phones' }))
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('renders ExperienceServerBoundary directly for non-Ogabassey merchants', async () => {
    const element = await ResolvedCollectionPage({
      params: Promise.resolve({ slug: 'acme', handle: 'phones' }),
    });
    const { container } = render(element);

    expect(
      container.querySelector('[data-ogabassey-index="collection"]')
    ).toBeNull();
    expect(screen.getByTestId('experience-server-boundary')).toHaveAttribute(
      'data-path',
      '/collections/phones'
    );
    expect(
      screen.getByRole('heading', { name: 'Phones Collection' })
    ).toBeInTheDocument();
  });

  it('wraps ExperienceServerBoundary with Ogabassey index container when template matches', async () => {
    mockGetRequestScopedMerchant.mockResolvedValueOnce({
      ...baseMerchant,
      template_id: OGABASSEY_TEMPLATE_ID,
    });

    const element = await ResolvedCollectionPage({
      params: Promise.resolve({ slug: 'ogabassey', handle: 'phones' }),
    });
    const { container } = render(element);

    const wrapper = container.querySelector(
      '[data-ogabassey-index="collection"]'
    );
    expect(wrapper).not.toBeNull();
    expect(
      wrapper?.querySelector('[data-testid="experience-server-boundary"]')
    ).not.toBeNull();
  });
});
