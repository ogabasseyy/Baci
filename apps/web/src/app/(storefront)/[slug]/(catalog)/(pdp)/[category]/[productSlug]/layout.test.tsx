import { use } from 'react';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { getProductRouteControl } from './category-product-route-control';
import CategoryProductLayout from './layout';
import { ResponsiveProductImageHint } from './responsive-product-image-hint';

vi.mock('./category-product-route-control', () => ({
  getProductRouteControl: vi.fn(),
}));

const src = 'https://cdn.ogabassey.com/core-assets/products/example.avif';
const published = {
  product: { imageLarge: src },
  merchant: { is_published: true, template_id: OGABASSEY_TEMPLATE_ID },
  categoryMismatch: false,
  needsValuesRedirect: false,
};

const params = (slug: string) =>
  Promise.resolve({ slug, category: 'smartphones', productSlug: 'example' });

function mockRoute(result: unknown) {
  vi.mocked(getProductRouteControl).mockResolvedValue({ result } as NonNullable<
    Awaited<ReturnType<typeof getProductRouteControl>>
  >);
}

describe('category product static image hint', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    'ogabassey.com',
    'Ogabassey.COM',
  ])('prepares the responsive default image independently of selection queries for %s', async (slug) => {
    mockRoute(published);

    const hint = await ResponsiveProductImageHint({ params: params(slug) });

    expect(hint?.props).toEqual({
      src,
      fetchPriority: 'low',
      omitCdnPreconnect: true,
    });
  });

  it('skips category redirects, unpublished products and external images', async () => {
    for (const result of [
      { ...published, categoryMismatch: true },
      { ...published, needsValuesRedirect: true },
      {
        ...published,
        merchant: { ...published.merchant, is_published: false },
      },
      {
        ...published,
        product: { imageLarge: 'https://example.org/phone.png' },
      },
    ]) {
      mockRoute(result);
      expect(
        await ResponsiveProductImageHint({ params: params('ogabassey.com') })
      ).toBeNull();
    }
  });

  it('does not look up another storefront for a speculative hint', async () => {
    expect(
      await ResponsiveProductImageHint({ params: params('other.example') })
    ).toBeNull();
    expect(getProductRouteControl).not.toHaveBeenCalled();
  });
});

it('contains a cold product route and keeps the layout hint optional', () => {
  const requestData = new Promise<string>(() => {});
  function ColdRoute() {
    return <main>{use(requestData)}</main>;
  }

  expect(() =>
    renderToString(
      <CategoryProductLayout params={params('other.example')}>
        <ColdRoute />
      </CategoryProductLayout>
    )
  ).not.toThrow();
});
