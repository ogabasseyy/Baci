// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { defineStorefront } from './define-storefront';

afterEach(() => cleanup());

describe('defineStorefront query-bearing bridge canonicalPath matching', () => {
  it('matches declared and categorized-alias routes on pathname while preserving query and hash in pathname prop', () => {
    const App = defineStorefront({
      routes: [
        { path: '/', view: 'home' },
        { path: '/search', view: 'search' },
        { path: '/products/[handle]', view: 'product' },
      ],
      views: {
        home: () => <main>Home</main>,
        search: ({ pathname }) => <main data-path={pathname}>Search View</main>,
        product: ({ pathname, params, productDetail }) => (
          <main data-path={pathname} data-handle={params.handle}>
            PDP: {productDetail?.name}
          </main>
        ),
        notFound: ({ pathname }) => <main>404: {pathname}</main>,
      },
    });

    const { unmount } = render(
      <App
        route={{
          epoch: 1,
          routeId: 'search',
          canonicalPath: '/search?q=orbit#results',
          params: {},
          publicDataRevision: '1',
        }}
        catalog={{ revision: '1', products: [] }}
      />
    );
    const searchMain = screen.getByRole('main');
    expect(searchMain.textContent).toBe('Search View');
    expect(searchMain.getAttribute('data-path')).toBe(
      '/search?q=orbit#results'
    );
    unmount();

    render(
      <App
        route={{
          epoch: 2,
          routeId: 'product',
          canonicalPath: '/phones/orbit-phone?variant=v1#specs',
          params: { handle: 'orbit-phone' },
          publicDataRevision: '1',
        }}
        catalog={{
          revision: '1',
          products: [
            {
              id: 'p1',
              slug: 'orbit-phone',
              name: 'Orbit Phone',
              price: 850000,
              currency: 'NGN',
              available: true,
              image: null,
              canonicalPath: '/phones/orbit-phone',
              variants: [],
            },
          ],
        }}
      />
    );
    const pdpMain = screen.getByRole('main');
    expect(pdpMain.textContent).toBe('PDP: Orbit Phone');
    expect(pdpMain.getAttribute('data-path')).toBe(
      '/phones/orbit-phone?variant=v1#specs'
    );
    expect(pdpMain.getAttribute('data-handle')).toBe('orbit-phone');
  });

  it('resolves product and variant SKU parameters in bridge-rendered /products/[sku] views', () => {
    const SkuApp = defineStorefront({
      routes: [
        { path: '/', view: 'home' },
        { path: '/products/[sku]', view: 'product' },
      ],
      views: {
        home: () => <main>Home</main>,
        product: ({ productDetail, params }) => (
          <main data-sku={params.sku}>PDP: {productDetail?.name}</main>
        ),
        notFound: () => <main>404</main>,
      },
    });

    const skuProduct = {
      id: 'p1',
      slug: 'phone',
      sku: 'PHONE-SKU',
      name: 'Orbit Phone',
      price: 850000,
      currency: 'NGN',
      available: true,
      image: null,
      canonicalPath: '/products/PHONE-SKU',
      variants: [
        {
          id: 'v1',
          sku: 'PHONE-VAR-256',
          label: '256GB',
          price: 900000,
          available: true,
        },
      ],
    };

    const { unmount } = render(
      <SkuApp
        route={{
          epoch: 1,
          routeId: 'product',
          canonicalPath: '/products/PHONE-SKU',
          params: { sku: 'PHONE-SKU' },
          publicDataRevision: '1',
        }}
        catalog={{ revision: '1', products: [skuProduct] }}
      />
    );
    expect(screen.getByRole('main').textContent).toBe('PDP: Orbit Phone');
    expect(screen.getByRole('main').getAttribute('data-sku')).toBe('PHONE-SKU');
    unmount();

    const { unmount: unmountVar } = render(
      <SkuApp
        route={{
          epoch: 2,
          routeId: 'product',
          canonicalPath: '/products/PHONE-VAR-256',
          params: { sku: 'PHONE-VAR-256' },
          publicDataRevision: '1',
        }}
        catalog={{ revision: '1', products: [skuProduct] }}
      />
    );
    expect(screen.getByRole('main').textContent).toBe('PDP: Orbit Phone');
    unmountVar();

    render(
      <SkuApp
        route={{
          epoch: 3,
          routeId: 'product',
          canonicalPath: '/products/MISSING-SKU',
          params: { sku: 'MISSING-SKU' },
          publicDataRevision: '1',
        }}
        catalog={{ revision: '1', products: [skuProduct] }}
      />
    );
    expect(screen.getByRole('main').textContent).toBe('404');
  });
});
