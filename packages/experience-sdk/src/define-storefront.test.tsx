// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { defineSection } from './define-section';
import {
  defineStorefront,
  matchStorefrontRoute,
  type StorefrontRenderProps,
} from './define-storefront';

const mkRoute = (
  canonicalPath: string,
  params: Record<string, string>,
  routeId = 'product'
) => ({ epoch: 1, routeId, canonicalPath, params, publicDataRevision: 'r' });

afterEach(cleanup);
const baseProps = (
  overrides: Partial<StorefrontRenderProps> = {}
): StorefrontRenderProps => ({
  view: 'home',
  pathname: '/',
  merchantSlug: 'ogabassey',
  title: 'Ogabassey',
  products: [],
  facets: { brands: [], conditions: [], totalMatches: 0 },
  productDetail: null,
  publicDataRevision: '3:8',
  ...overrides,
});
describe('defineSection & defineStorefront (True-404 router)', () => {
  const HeroSection = defineSection({
    type: 'hero-banner',
    label: 'Hero Banner',
    defaultSettings: { headline: 'Default Headline' },
    parseSettings: (raw) => {
      const obj = raw as { headline?: unknown };
      if (typeof obj?.headline !== 'string' || !obj.headline.trim()) {
        throw new Error('headline required');
      }
      return { headline: obj.headline };
    },
    Component: ({ settings }) => <h1>{settings.headline}</h1>,
  });

  const GridSection = defineSection({
    type: 'product-grid',
    label: 'Product Grid',
    defaultSettings: { columns: 4 },
    Component: ({ settings }) => <p>Columns: {settings.columns}</p>,
  });

  it('renders declared composable home sections and preserves default value types on incompatible overrides', () => {
    const App = defineStorefront({
      routes: [
        { path: '/', view: 'home' },
        { path: '/[category]', view: 'collection' },
        { path: '/[category]/[productSlug]', view: 'product' },
      ],
      sections: [HeroSection, GridSection],
      defaultHomeLayout: [
        { id: 's1', type: 'hero-banner', settings: { headline: '' } },
        {
          id: 's2',
          type: 'product-grid',
          settings: { columns: '3' as unknown as number },
        },
      ],
      cspAllowlist: { imgOrigins: ['https://images.unsplash.com'] },
    });

    render(<App {...baseProps()} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Default Headline'
    );
    expect(screen.getByText('Columns: 4')).toBeTruthy();
    expect(App.storefrontManifest.sectionTypes).toEqual([
      'hero-banner',
      'product-grid',
    ]);
    expect(App.storefrontManifest.cspAllowlist.imgOrigins).toEqual([
      'https://images.unsplash.com',
    ]);
  });

  it('enforces True-404 on undeclared paths, upstream not_found, missing PDP, and declared routes lacking a view renderer', () => {
    const shellCalls: Array<{ isNotFound: boolean; view: string }> = [];
    const App = defineStorefront({
      routes: [
        { path: '/', view: 'home' },
        { path: '/search', view: 'search' },
        { path: '/[category]', view: 'collection' },
        { path: '/[category]/[productSlug]', view: 'product' },
      ],
      views: {
        home: () => <main>Home View</main>,
        collection: ({ params }) => <main>Category: {params.category}</main>,
        product: ({ productDetail }) => <main>PDP: {productDetail?.name}</main>,
        notFound: ({ pathname }) => <main>404 at {pathname}</main>,
      },
      Shell: ({ props, isNotFound, children }) => {
        shellCalls.push({ isNotFound, view: props.view });
        return <div>{children}</div>;
      },
    });

    for (const [props, expected] of [
      [{ pathname: '/a/b/c', view: 'home' as const }, '404 at /a/b/c'],
      [
        { pathname: '/unknown-category', view: 'not_found' as const },
        '404 at /unknown-category',
      ],
      [
        {
          pathname: '/phones/missing-phone',
          view: 'product' as const,
          productDetail: null,
        },
        '404 at /phones/missing-phone',
      ],
      [{ pathname: '/search', view: 'search' as const }, '404 at /search'],
    ] as const) {
      const { unmount } = render(<App {...baseProps(props)} />);
      expect(screen.getByRole('main').textContent).toBe(expected);
      unmount();
    }
    expect(shellCalls).toHaveLength(4);
    expect(
      shellCalls.every((c) => c.isNotFound && c.view === 'not_found')
    ).toBe(true);
  });

  it('prefers static routes regardless of declaration order, blocks encoded /%5Fbaci, and binds __proto__ safely', () => {
    const routes = [
      { path: '/[category]', view: 'collection' as const },
      { path: '/search', view: 'search' as const },
      { path: '/proto/:__proto__', view: 'collection' as const },
    ];
    expect(matchStorefrontRoute('/search', routes)).toEqual({
      view: 'search',
      params: {},
    });
    expect(matchStorefrontRoute('/phones', routes)).toEqual({
      view: 'collection',
      params: { category: 'phones' },
    });
    expect(matchStorefrontRoute('/_baci/catalog', routes)).toBeNull();
    expect(matchStorefrontRoute('/%5Fbaci/catalog', routes)).toBeNull();

    const protoMatch = matchStorefrontRoute('/proto/example', routes);
    expect(protoMatch?.view).toBe('collection');
    expect(Object.getPrototypeOf(protoMatch?.params)).toBeNull();
    expect(
      Object.getOwnPropertyDescriptor(protoMatch?.params ?? {}, '__proto__')
        ?.value
    ).toBe('example');
  });

  it('renders cleanly when invoked with { route, catalog } commerce-bridge props inside experience-runner', () => {
    const App = defineStorefront({
      routes: [
        { path: '/', view: 'home' },
        { path: '/products/[productSlug]', view: 'product' },
      ],
      views: {
        home: ({ products }) => <h1>Bridge Home ({products.length})</h1>,
        product: ({ productDetail }) => (
          <h1>Bridge PDP: {productDetail?.name}</h1>
        ),
      },
    });
    const catalog = {
      revision: 'rev-1',
      products: [
        {
          id: 'prod-1',
          slug: 'orbit-pro',
          name: 'Orbit Pro Max',
          price: 850000,
          currency: 'NGN',
          image: null,
          variants: [{ id: 'var-1', label: '256GB Obsidian', available: true }],
        },
      ],
    };
    const { unmount } = render(
      <App catalog={catalog} route={mkRoute('/', {}, 'home')} />
    );
    expect(
      screen.getByRole('heading', { name: 'Bridge Home (1)' })
    ).toBeDefined();
    unmount();

    render(
      <App
        catalog={catalog}
        merchantSlug="orbit-gadgets"
        route={mkRoute('/products/orbit-pro', { productSlug: 'orbit-pro' })}
      />
    );
    expect(
      screen.getByRole('heading', { name: 'Bridge PDP: Orbit Pro Max' })
    ).toBeDefined();
  });

  it('resolves bridge product routes using productId or custom param names and renders 404 when param is missing', () => {
    const App = defineStorefront({
      routes: [{ path: '/products/[productId]', view: 'product' }],
      views: {
        product: ({ productDetail, merchantSlug }) => (
          <h1>
            {merchantSlug}:{productDetail?.name}
          </h1>
        ),
        notFound: () => <h1>Missing Product 404</h1>,
      },
    });
    const catalog = {
      revision: 'rev-2',
      products: [
        {
          id: 'prod-1',
          slug: 'first',
          name: 'First',
          price: 10,
          currency: 'NGN',
          image: null,
          variants: [],
        },
        {
          id: 'prod-2',
          slug: 'second',
          name: 'Second',
          price: 20,
          currency: 'NGN',
          image: null,
          variants: [],
        },
      ],
    };
    const { unmount } = render(
      <App
        catalog={catalog}
        merchantSlug="orbit-gadgets"
        route={mkRoute('/products/prod-2', { productId: 'prod-2' })}
      />
    );
    expect(
      screen.getByRole('heading', { name: 'orbit-gadgets:Second' })
    ).toBeDefined();
    unmount();

    render(
      <App
        catalog={catalog}
        merchantSlug="orbit-gadgets"
        route={mkRoute('/products', {})}
      />
    );
    expect(
      screen.getByRole('heading', { name: 'Missing Product 404' })
    ).toBeDefined();
  });

  it('selects the product segment rather than leading locale/category params on multi-segment product routes', () => {
    const App = defineStorefront({
      routes: [{ path: '/[locale]/products/[sku]', view: 'product' }],
      views: {
        product: ({ productDetail }) => (
          <h1>Localized:{productDetail?.name}</h1>
        ),
        notFound: () => <h1>Localized 404</h1>,
      },
    });
    render(
      <App
        catalog={{
          revision: 'rev-3',
          products: [
            {
              id: 'p-orbit',
              slug: 'orbit',
              name: 'OrbitLocalized',
              price: 500,
              currency: 'NGN',
              image: null,
              variants: [],
            },
          ],
        }}
        route={mkRoute('/en/products/orbit', { locale: 'en', sku: 'orbit' })}
      />
    );
    expect(
      screen.getByRole('heading', { name: 'Localized:OrbitLocalized' })
    ).toBeDefined();
  });
});
