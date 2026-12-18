import { Fragment, Suspense } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./model-family-lead-image-preload', () => ({
  ModelFamilyLeadImagePreload: () => null,
}));

const mockLoadIndexablePage = vi.fn();
const mockRender = vi.fn();
vi.mock('./model-family-page-runtime', () => ({
  modelFamilyPageRuntime: {
    loadIndexablePage: (...args: unknown[]) => mockLoadIndexablePage(...args),
    render: (...args: unknown[]) => mockRender(...args),
  },
}));

describe('model family authority page', () => {
  it('uses indexable canonical metadata from the loader', async () => {
    mockLoadIndexablePage.mockResolvedValue({
      page: {
        metaTitle: 'Samsung Galaxy S Phones and Prices in Nigeria | Store',
        metaDescription: 'Compare Galaxy S phones.',
        canonicalUrl:
          'https://store.test/smartphones/brands/samsung/families/galaxy-s',
      },
    });
    const { generateMetadata } = await import('./page');
    const metadata = await generateMetadata({
      params: Promise.resolve({
        slug: 'store',
        category: 'smartphones',
        brandSlug: 'samsung',
        familySlug: 'galaxy-s',
      }),
    });
    expect(metadata).toMatchObject({
      title: {
        absolute: 'Samsung Galaxy S Phones and Prices in Nigeria | Store',
      },
      alternates: {
        canonical:
          'https://store.test/smartphones/brands/samsung/families/galaxy-s',
      },
      openGraph: {
        title: 'Samsung Galaxy S Phones and Prices in Nigeria | Store',
        description: 'Compare Galaxy S phones.',
        url: 'https://store.test/smartphones/brands/samsung/families/galaxy-s',
        type: 'website',
        images: [
          {
            url: 'https://store.test/opengraph-image',
            alt: 'Samsung Galaxy S Phones and Prices in Nigeria | Store',
          },
        ],
      },
      twitter: {
        card: 'summary_large_image',
        images: ['https://store.test/opengraph-image'],
      },
    });
  });

  it('commits custom-domain family hubs directly while keeping path routes in Suspense', async () => {
    const { default: ModelFamilyPage } = await import('./page');
    const customDomainUi = ModelFamilyPage({
      params: Promise.resolve({
        slug: 'ogabassey.com',
        category: 'smartphones',
        brandSlug: 'samsung',
        familySlug: 'galaxy-s',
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

    const pathUi = ModelFamilyPage({
      params: Promise.resolve({
        slug: 'ogabassey',
        category: 'smartphones',
        brandSlug: 'samsung',
        familySlug: 'galaxy-s',
      }),
    }) as typeof customDomainUi;
    const pathBody = await pathUi.props.children[1].type(
      pathUi.props.children[1].props
    );
    expect(pathBody.type).toBe(Suspense);
  });
});
