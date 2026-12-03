// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  defineStorefront,
  type StorefrontRenderProps,
} from './define-storefront';

describe('defineStorefront incomplete preview snapshot PDP handling', () => {
  it('renders product view instead of authoritative notFound when snapshotIncomplete is true and productDetail is omitted', () => {
    const App = defineStorefront({
      routes: [
        { path: '/', view: 'home' },
        { path: '/products/[handle]', view: 'product' },
      ],
      views: {
        home: () => <main>Home</main>,
        product: ({ params, productDetail, snapshotIncomplete }) => (
          <main>
            PDP:{params.handle}:{productDetail?.name ?? 'pending'}:
            {String(Boolean(snapshotIncomplete))}
          </main>
        ),
        notFound: ({ pathname }) => <main>404:{pathname}</main>,
      },
    });

    const base: StorefrontRenderProps = {
      view: 'product',
      pathname: '/products/omitted-flagship',
      merchantSlug: 'orbit-gadgets',
      title: 'omitted-flagship',
      products: [],
      facets: { brands: [], conditions: [], totalMatches: 400 },
      productDetail: null,
      publicDataRevision: '4:2',
      snapshotIncomplete: true,
    };

    const { unmount } = render(<App {...base} />);
    expect(screen.getByRole('main').textContent).toBe(
      'PDP:omitted-flagship:pending:true'
    );
    unmount();

    render(<App {...base} snapshotIncomplete={false} />);
    expect(screen.getByRole('main').textContent).toBe(
      '404:/products/omitted-flagship'
    );
  });
});
