import { Fragment, Suspense } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./brand-authority-lead-image-preload', () => ({
  BrandAuthorityLeadImagePreload: () => null,
}));

const mockLoadBrandAuthorityPage = vi.fn();
const mockNotFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});

vi.mock('@/lib/seo-utils', () => ({
  getIndexableRobotsMetadata: () => ({ index: true, follow: true }),
}));
vi.mock('./brand-authority-page-runtime', () => ({
  brandAuthorityPageRuntime: {
    loadIndexablePage: async (...args: unknown[]) => {
      const page = await mockLoadBrandAuthorityPage(...args);
      if (!page) {
        mockNotFound();
      }
      return { page, resolvedParams: {} };
    },
    render: vi.fn(),
  },
}));

const pageModel = {
  canonicalUrl: 'https://ogabassey.com/smartphones/brands/samsung',
  metaTitle: 'Samsung Phones and Prices in Nigeria | Ogabassey',
  metaDescription: 'Compare active Samsung phones and prices.',
  merchant: { slug: 'ogabassey', custom_domain: 'ogabassey.com' },
};

describe('brand authority page metadata', () => {
  it('publishes a self-canonical indexable metadata contract', async () => {
    mockLoadBrandAuthorityPage.mockResolvedValue(pageModel);
    const { generateMetadata } = await import('./page');
    const metadata = await generateMetadata({
      params: Promise.resolve({
        slug: 'ogabassey',
        category: 'smartphones',
        brandSlug: 'samsung',
      }),
    });

    expect(metadata).toMatchObject({
      title: { absolute: pageModel.metaTitle },
      alternates: { canonical: pageModel.canonicalUrl },
      robots: { index: true, follow: true },
      openGraph: {
        title: pageModel.metaTitle,
        description: pageModel.metaDescription,
        url: pageModel.canonicalUrl,
        type: 'website',
        images: [
          {
            url: 'https://ogabassey.com/opengraph-image',
            alt: pageModel.metaTitle,
          },
        ],
      },
      twitter: {
        card: 'summary_large_image',
        title: pageModel.metaTitle,
        description: pageModel.metaDescription,
        images: ['https://ogabassey.com/opengraph-image'],
      },
    });
  });

  it('returns not found when the loader rejects a thin hub', async () => {
    mockLoadBrandAuthorityPage.mockResolvedValue(null);
    const { generateMetadata } = await import('./page');

    await expect(
      generateMetadata({
        params: Promise.resolve({
          slug: 'ogabassey',
          category: 'smartphones',
          brandSlug: 'unknown',
        }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('commits custom-domain hubs directly while keeping path routes in Suspense', async () => {
    const { default: BrandAuthorityPage } = await import('./page');
    const customDomainUi = BrandAuthorityPage({
      params: Promise.resolve({
        slug: 'ogabassey.com',
        category: 'smartphones',
        brandSlug: 'samsung',
      }),
    }) as {
      type: unknown;
      props: {
        children: [
          { props: { params: unknown } },
          {
            type: (props: unknown) => Promise<React.ReactElement>;
            props: unknown;
          },
        ];
      };
    };

    expect(customDomainUi.type).toBe(Fragment);
    expect(customDomainUi.props.children[0].props).toHaveProperty('params');
    const customDomainBody = await customDomainUi.props.children[1].type(
      customDomainUi.props.children[1].props
    );
    expect(customDomainBody.type).not.toBe(Suspense);

    const pathUi = BrandAuthorityPage({
      params: Promise.resolve({
        slug: 'ogabassey',
        category: 'smartphones',
        brandSlug: 'samsung',
      }),
    }) as typeof customDomainUi;
    const pathBody = await pathUi.props.children[1].type(
      pathUi.props.children[1].props
    );
    expect(pathBody.type).toBe(Suspense);
  });
});
