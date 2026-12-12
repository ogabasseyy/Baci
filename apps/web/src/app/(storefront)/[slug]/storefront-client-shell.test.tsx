import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { Suspense } from 'react';
import { flushSync } from 'react-dom';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useV2Saved } from '@/components/storefront/ogabassey/providers/v2-saved-context';
import type { Product as OgabasseyProduct } from '@/components/storefront/ogabassey/types';
import { useCart } from '@/hooks/cart/cart-context';
import { useMerchant } from '@/hooks/merchant/use-merchant';
import type { Product } from '@/lib/products';

const pathnameControl = vi.hoisted(() => ({
  chatwootProps: [] as Array<{
    config: unknown;
    configPending?: boolean;
  }>,
  pendingPromise: null as Promise<never> | null,
  value: '/acme-gadgets',
}));

vi.mock('next/navigation', () => ({
  usePathname: () => {
    if (pathnameControl.pendingPromise) {
      throw pathnameControl.pendingPromise;
    }
    return pathnameControl.value;
  },
}));
vi.mock('@/components/storefront/chatwoot-widget', () => ({
  ChatwootWidget: ({
    children,
    config,
    configPending,
  }: {
    children: React.ReactNode;
    config: unknown;
    configPending?: boolean;
  }) => {
    pathnameControl.chatwootProps.push({ config, configPending });
    return <>{children}</>;
  },
}));
vi.mock('@/components/storefront/experience/ExperienceShell', () => ({
  ExperienceShell: ({
    children,
    merchantSlug,
  }: {
    children: React.ReactNode;
    merchantSlug: string;
  }) => (
    <div data-merchant-slug={merchantSlug} data-testid="experience-shell">
      {children}
    </div>
  ),
}));
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/analytics/send-tracked-event', () => ({
  sendTrackedEvent: vi.fn().mockResolvedValue(undefined),
}));

import { StorefrontClientShell } from './storefront-client-shell';
import { StorefrontNativeChromeSlot } from './storefront-native-chrome-slot';
import { StorefrontShellBridgeContext } from './storefront-shell-bridge-context';
import { StorefrontShellBridgeSync } from './storefront-shell-bridge-sync';
import { StorefrontShellUnpublishedSync } from './storefront-shell-unpublished-sync';

const testProduct: Product = {
  id: 'prod-1',
  merchant_id: 'merchant-acme',
  name: 'Galaxy S24',
  slug: 'galaxy-s24',
  price: 500_000,
  description: 'Flagship phone',
  status: 'active',
  manage_stock: false,
  stock: 5,
  image: '/s24.png',
  imageLarge: '/s24.png',
  imageHint: 'Galaxy S24',
  brand: 'Samsung',
  gtin: '',
  mpn: 's24',
};

const savedTestProduct: OgabasseyProduct = {
  id: 'prod-1',
  name: 'Galaxy S24',
  price: '₦500,000',
  image: '/s24.png',
  description: 'Flagship phone',
};

function RealProviderProbe() {
  const merchantCtx = useMerchant();
  const cartCtx = useCart();
  const savedCtx = useV2Saved();

  return (
    <section>
      <h1>Product Shell Probe</h1>
      <p data-testid="merchant-slug">
        {merchantCtx.merchant?.slug ?? 'pending'}
      </p>
      <p data-testid="cart-slug">{cartCtx.merchantSlug ?? 'unbound'}</p>
      <p data-testid="cart-hydrated">{String(cartCtx.isHydrated)}</p>
      <p data-testid="cart-count">{cartCtx.totalItems}</p>
      <p data-testid="saved-count">{savedCtx.savedItems.length}</p>
      <button type="button" onClick={() => cartCtx.addToCart(testProduct, 1)}>
        Add probe
      </button>
      <button
        type="button"
        onClick={() => savedCtx.toggleSaved(savedTestProduct)}
      >
        Toggle saved
      </button>
    </section>
  );
}

describe('StorefrontClientShell with real providers', () => {
  beforeEach(() => {
    window.localStorage.clear();
    pathnameControl.chatwootProps.length = 0;
    pathnameControl.pendingPromise = null;
    pathnameControl.value = '/acme-gadgets';
  });

  it('allows only the initial Ogabassey binding to yield during hydration', async () => {
    const appearance = { mode: 'light', variant: 'ogabassey' } as const;
    render(
      <StorefrontClientShell
        fallbackAppearance={appearance}
        headerSlot={null}
        dynamicSlot={
          <StorefrontShellBridgeContext.Consumer>
            {(publish) =>
              ['first', 'second'].map((slug) => (
                <button
                  key={slug}
                  type="button"
                  onClick={() =>
                    publish?.({
                      kind: 'ready',
                      appearance,
                      chatwootConfig: null,
                      experienceState: { status: 'none' },
                      shellSnapshot: {
                        merchant: {
                          id: slug,
                          user_id: '',
                          business_name: slug,
                          business_type: 'electronics',
                          slug,
                          template_id: 'ogabassey',
                          is_published: true,
                        },
                        routingMode: 'path',
                        basePath: `/${slug}`,
                        navigationCategories: [],
                      },
                    })
                  }
                >
                  {slug}
                </button>
              ))
            }
          </StorefrontShellBridgeContext.Consumer>
        }
      >
        <RealProviderProbe />
      </StorefrontClientShell>
    );

    await act(async () => {
      flushSync(() => screen.getByText('first').click());
      expect(screen.getByTestId('cart-slug')).toHaveTextContent('unbound');
    });
    expect(screen.getByTestId('cart-slug')).toHaveTextContent('first');
    await act(async () => {
      flushSync(() => screen.getByText('second').click());
      expect(screen.getByTestId('cart-slug')).toHaveTextContent('second');
    });
  });

  it('keeps route children rendered when usePathname suspends and prevents cross-merchant cart writes until tenant bridge binds', async () => {
    // Seed a cart from a previously visited merchant to verify it does not leak.
    window.localStorage.setItem('baci-cart-merchant-slug', 'prev-store');
    window.localStorage.setItem(
      'baci-cart-prev-store-guest',
      JSON.stringify([{ ...testProduct, id: 'stale-item', quantity: 2 }])
    );

    pathnameControl.pendingPromise = new Promise<never>(() => undefined);

    const { rerender } = render(
      <StorefrontClientShell
        dynamicSlot={null}
        fallbackAppearance={{ mode: 'light', variant: 'default' }}
        headerSlot={
          <StorefrontNativeChromeSlot>
            <div data-testid="header-chrome">Header</div>
          </StorefrontNativeChromeSlot>
        }
      >
        <RealProviderProbe />
      </StorefrontClientShell>
    );

    // Children commit immediately despite usePathname() suspending.
    expect(pathnameControl.chatwootProps.at(-1)).toEqual({
      config: null,
      configPending: true,
    });
    expect(
      screen.getByRole('heading', { name: 'Product Shell Probe' })
    ).toBeInTheDocument();
    expect(screen.getByTestId('cart-slug')).toHaveTextContent('unbound');
    expect(screen.getByTestId('cart-hydrated')).toHaveTextContent('false');
    expect(screen.getByTestId('cart-count')).toHaveTextContent('0');

    // Early mutation before tenant bridge resolves must not persist into prev-store.
    fireEvent.click(screen.getByRole('button', { name: 'Add probe' }));
    expect(screen.getByTestId('cart-count')).toHaveTextContent('0');
    expect(
      JSON.parse(
        window.localStorage.getItem('baci-cart-prev-store-guest') || '[]'
      )
    ).toHaveLength(1);

    pathnameControl.pendingPromise = null;

    const acmeSnapshot = {
      merchant: {
        id: 'merchant-acme',
        user_id: '',
        business_name: 'Acme Gadgets',
        business_type: 'electronics',
        slug: 'acme-gadgets',
        template_id: 'ogabassey',
        is_published: true,
      },
      routingMode: 'path' as const,
      basePath: '/acme-gadgets',
      navigationCategories: [],
    };

    await act(async () => {
      rerender(
        <StorefrontClientShell
          dynamicSlot={
            <Suspense fallback={null}>
              <StorefrontShellBridgeSync
                appearance={{ mode: 'light', variant: 'default' }}
                chatwootConfig={null}
                experienceState={{ status: 'none' }}
                shellSnapshot={acmeSnapshot}
              />
            </Suspense>
          }
          fallbackAppearance={{ mode: 'light', variant: 'default' }}
          headerSlot={
            <StorefrontNativeChromeSlot>
              <div data-testid="header-chrome">Header</div>
            </StorefrontNativeChromeSlot>
          }
        >
          <RealProviderProbe />
        </StorefrontClientShell>
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('cart-slug')).toHaveTextContent('acme-gadgets');
    });
    expect(pathnameControl.chatwootProps.at(-1)).toEqual({
      config: null,
      configPending: false,
    });
    expect(screen.getByTestId('merchant-slug')).toHaveTextContent(
      'acme-gadgets'
    );
    expect(screen.getByTestId('cart-hydrated')).toHaveTextContent('true');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');

    // Once bound, cart mutations persist under acme-gadgets and V2SavedProvider works for non-ogabassey slugs.
    fireEvent.click(screen.getByRole('button', { name: 'Add probe' }));
    expect(screen.getByTestId('cart-count')).toHaveTextContent('1');

    fireEvent.click(screen.getByRole('button', { name: 'Toggle saved' }));
    expect(screen.getByTestId('saved-count')).toHaveTextContent('1');
  });

  it('hides native chrome and route body when unpublished sync fires', async () => {
    render(
      <StorefrontClientShell
        dynamicSlot={
          <StorefrontShellUnpublishedSync
            appearance={{ mode: 'light', variant: 'default' }}
          />
        }
        fallbackAppearance={{ mode: 'light', variant: 'default' }}
        headerSlot={
          <StorefrontNativeChromeSlot>
            <div data-testid="header-chrome">Header</div>
          </StorefrontNativeChromeSlot>
        }
      >
        <section>Private content</section>
      </StorefrontClientShell>
    );

    await waitFor(() => {
      expect(screen.queryByText('Private content')).not.toBeInTheDocument();
    });
    expect(screen.queryByTestId('header-chrome')).not.toBeInTheDocument();
  });

  it('does not call crypto.randomUUID during SSR rendering of StorefrontClientShell', () => {
    const randomUuidSpy = vi.spyOn(crypto, 'randomUUID');
    randomUuidSpy.mockClear();

    const html = renderToString(
      <StorefrontClientShell
        dynamicSlot={null}
        fallbackAppearance={{ mode: 'light', variant: 'default' }}
        headerSlot={null}
      >
        <RealProviderProbe />
      </StorefrontClientShell>
    );
    expect(html).toContain('Product Shell Probe');
    expect(randomUuidSpy).not.toHaveBeenCalled();
  });
});
