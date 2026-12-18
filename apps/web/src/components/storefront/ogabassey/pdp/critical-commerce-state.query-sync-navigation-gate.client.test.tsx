import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { Route } from 'next';
import { type ReactNode, StrictMode, Suspense, use, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateCartItemId } from '@/hooks/cart/cart-storage';
import { createCriticalCartProduct } from './critical-cart-product';
import {
  OgabasseyPdpCriticalCommerceControls,
  OgabasseyPdpCriticalCommerceProvider,
  OgabasseyPdpCriticalQuerySync,
} from './critical-commerce.client';

const cartMocks = vi.hoisted(() => ({
  addToCart: vi.fn(),
  cart: [] as Array<Record<string, unknown>>,
  removeFromCart: vi.fn(),
  updateQuantity: vi.fn(),
}));

vi.mock('@/hooks/cart', () => ({
  useCart: () => ({
    addToCart: cartMocks.addToCart,
    cart: cartMocks.cart,
    removeFromCart: cartMocks.removeFromCart,
    sharedCartEnabled: false,
    updateQuantity: cartMocks.updateQuantity,
  }),
}));

vi.mock('../pages/product-details-page/assurance-default-note', () => ({
  AssuranceDefaultNote: () => null,
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    prefetch,
    ...props
  }: {
    children: ReactNode;
    href: string;
    prefetch?: boolean;
  }) => (
    <a href={href} data-prefetch={String(prefetch)} {...props}>
      {children}
    </a>
  ),
}));

const offerProduct = createCriticalCartProduct({
  id: 'prod-nav-gate',
  brand: 'Google',
  description: 'Pixel 9 Pro',
  gtin: '',
  name: 'Pixel 9 Pro',
  slug: 'pixel-9-pro',
  price: 900_000,
  status: 'active',
  manage_stock: true,
  mpn: 'pixel-9-pro',
  stock: 5,
  stock_quantity: 5,
  has_variants: false,
  image: 'https://cdn.ogabassey.com/core-assets/products/pixel-9-pro.avif',
  imageHint: 'Pixel 9 Pro',
  imageLarge: 'https://cdn.ogabassey.com/core-assets/products/pixel-9-pro.avif',
  variants: [],
  offers: [
    {
      id: 'offer-used',
      condition: 'used',
      price: 720_000,
      stock_quantity: 2,
    },
  ],
});

interface SyncPayload {
  canonicalReset?: boolean;
  initialOfferId?: string | null;
  routeOfferMissing?: boolean;
}

function StreamedQuerySync({
  payloadPromise,
}: {
  payloadPromise: Promise<SyncPayload>;
}) {
  const payload = use(payloadPromise);
  return <OgabasseyPdpCriticalQuerySync {...payload} />;
}

describe('OgabasseyPdpCriticalCommerceProvider navigation query-gate reset', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cartMocks.cart = [];
  });

  it('re-arms the purchase gate and hides stale In Cart steppers when client navigation suspends query sync for ?offer_id=removed', async () => {
    cartMocks.cart = [
      {
        cartItemId: generateCartItemId(offerProduct.id, {
          condition: 'used',
          offerId: 'offer-used',
        }),
        condition: 'used',
        id: offerProduct.id,
        offerId: 'offer-used',
        quantity: 1,
      },
    ];

    const initialResolvedPromise = Promise.resolve<SyncPayload>({
      initialOfferId: 'offer-used',
      routeOfferMissing: false,
    });
    let resolveNextNavigation!: (payload: SyncPayload) => void;
    const pendingRemovedOfferPromise = new Promise<SyncPayload>((resolve) => {
      resolveNextNavigation = resolve;
    });
    let switchPayloadPromise!: (nextPromise: Promise<SyncPayload>) => void;

    function NavigationHarness() {
      const [payloadPromise, setPayloadPromise] = useState(
        () => initialResolvedPromise
      );
      switchPayloadPromise = setPayloadPromise;

      return (
        <OgabasseyPdpCriticalCommerceProvider
          awaitingQuerySelectionSync
          cartProduct={offerProduct}
          variantCount={0}
        >
          <Suspense fallback={null}>
            <StreamedQuerySync payloadPromise={payloadPromise} />
          </Suspense>
          <OgabasseyPdpCriticalCommerceControls
            cartHref={'/cart' as Route}
            productName="Pixel 9 Pro"
          />
        </OgabasseyPdpCriticalCommerceProvider>
      );
    }

    await act(async () => {
      render(<NavigationHarness />);
      await initialResolvedPromise;
    });

    expect(screen.getByText('In Cart')).toBeInTheDocument();

    await act(async () => {
      switchPayloadPromise(pendingRemovedOfferPromise);
      await Promise.resolve();
    });

    expect(screen.queryByText('In Cart')).not.toBeInTheDocument();
    const relockedButton = screen.getByRole('button', { name: 'Add to cart' });
    expect(relockedButton).toHaveAttribute('aria-disabled', 'true');
    expect(relockedButton).toHaveAttribute('aria-busy', 'true');
    await act(async () => {
      fireEvent.click(relockedButton);
    });
    expect(cartMocks.addToCart).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Confirming selected option availability...'
    );

    await act(async () => {
      resolveNextNavigation({ initialOfferId: null, routeOfferMissing: true });
      await pendingRemovedOfferPromise;
    });

    await waitFor(() => {
      const missingOfferButton = screen.getByRole('button', {
        name: 'Add to cart',
      });
      expect(missingOfferButton).toHaveAttribute('aria-disabled', 'true');
      expect(missingOfferButton).not.toHaveAttribute('aria-busy');
    });
    expect(screen.getByRole('status')).toHaveTextContent(
      'This offer is no longer available.'
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
    });
    expect(cartMocks.addToCart).not.toHaveBeenCalled();
  });

  it('unlocks under StrictMode and recovers across canonicalReset after a pending navigation', async () => {
    const initialResolvedPromise = Promise.resolve<SyncPayload>({
      initialOfferId: 'offer-used',
      routeOfferMissing: false,
    });
    let resolveCanonicalNavigation!: (payload: SyncPayload) => void;
    const pendingCanonicalPromise = new Promise<SyncPayload>((resolve) => {
      resolveCanonicalNavigation = resolve;
    });
    let switchPayloadPromise!: (nextPromise: Promise<SyncPayload>) => void;

    function StrictNavigationHarness() {
      const [payloadPromise, setPayloadPromise] = useState(
        () => initialResolvedPromise
      );
      switchPayloadPromise = setPayloadPromise;

      return (
        <StrictMode>
          <OgabasseyPdpCriticalCommerceProvider
            awaitingQuerySelectionSync
            cartProduct={offerProduct}
            variantCount={0}
          >
            <Suspense fallback={null}>
              <StreamedQuerySync payloadPromise={payloadPromise} />
            </Suspense>
            <OgabasseyPdpCriticalCommerceControls
              cartHref={'/cart' as Route}
              productName="Pixel 9 Pro"
            />
          </OgabasseyPdpCriticalCommerceProvider>
        </StrictMode>
      );
    }

    await act(async () => {
      render(<StrictNavigationHarness />);
      await initialResolvedPromise;
    });

    const initialButton = screen.getByRole('button', { name: 'Add to cart' });
    expect(initialButton).not.toHaveAttribute('aria-disabled');
    expect(initialButton).not.toHaveAttribute('aria-busy');

    await act(async () => {
      switchPayloadPromise(pendingCanonicalPromise);
      await Promise.resolve();
    });

    const relockedButton = screen.getByRole('button', { name: 'Add to cart' });
    expect(relockedButton).toHaveAttribute('aria-disabled', 'true');
    expect(relockedButton).toHaveAttribute('aria-busy', 'true');

    await act(async () => {
      resolveCanonicalNavigation({ canonicalReset: true });
      await pendingCanonicalPromise;
    });

    await waitFor(() => {
      const canonicalButton = screen.getByRole('button', {
        name: 'Add to cart',
      });
      expect(canonicalButton).not.toHaveAttribute('aria-disabled');
      expect(canonicalButton).not.toHaveAttribute('aria-busy');
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
    });
    expect(cartMocks.addToCart).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'prod-nav-gate',
        price: 900_000,
      }),
      1,
      undefined
    );
  });
});
