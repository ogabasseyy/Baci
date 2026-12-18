import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCart } from './cart-context';
import {
  fetchSharedCartProducts,
  fetchSharedCartSnapshot,
  sendSharedCartCommand,
} from './shared-cart-client';
import * as revokeClient from './shared-cart-session-revoke-client';
import { saveSharedCartImportReceipt } from './shared-cart-storage';
import { StorefrontCartProvider } from './storefront-cart-provider';
import {
  makeProviderCartLine as cartLine,
  createLocalStorageMock,
  PROVIDER_MERCHANT_B_ID as MERCHANT_B,
  makeProviderProduct,
  makeProviderSnapshot,
  resetCartSessionHintForTests,
  writeCartSessionHint,
} from './storefront-cart-provider.test-support';

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: vi.fn((url: RequestInfo | URL, options?: RequestInit) =>
    globalThis.fetch(url, options)
  ),
}));
vi.mock('./shared-cart-client', () => ({
  bootstrapSharedCart: vi.fn(),
  createSharedCart: vi.fn(),
  fetchSharedCartProducts: vi.fn(),
  fetchSharedCartSnapshot: vi.fn(),
  sendSharedCartCommand: vi.fn(),
}));

const localStorageMock = createLocalStorageMock();
Object.defineProperty(window, 'localStorage', { value: localStorageMock });

const product = makeProviderProduct({
  merchant_id: MERCHANT_B,
  image: '',
  imageLarge: '',
  imageHint: '',
  images: [],
});

function CartHarness({ onOutcome }: { onOutcome: (outcome: string) => void }) {
  const cart = useCart();

  return (
    <div>
      <span data-testid="hydrated">{String(cart.isHydrated)}</span>
      <span data-testid="slug">{cart.merchantSlug ?? 'null'}</span>
      <span data-testid="shared">
        {String(Boolean(cart.sharedCartEnabled))}
      </span>
      <span data-testid="command-port">
        {String(Boolean(cart.experienceCommandPort))}
      </span>
      <span data-testid="ids">
        {cart.cart.map((item) => item.id).join(',')}
      </span>
      <button
        type="button"
        onClick={() => onOutcome(cart.addToCart(product, 1))}
      >
        Add item
      </button>
    </div>
  );
}

describe('StorefrontCartProvider awaitingTenantBinding', () => {
  beforeEach(() => {
    localStorageMock.clear();
    resetCartSessionHintForTests();
    vi.clearAllMocks();
    vi.mocked(fetchSharedCartProducts).mockResolvedValue(new Map());
  });

  afterEach(() => {
    resetCartSessionHintForTests();
  });

  it('defers storage hydration and rejects mutations until awaitingTenantBinding resolves in legacy mode', async () => {
    localStorageMock.setItem('baci-cart-merchant-slug', 'prev-store');
    localStorageMock.setItem(
      'baci-cart-prev-store-guest',
      JSON.stringify([{ ...product, id: 'stale-item', quantity: 1 }])
    );
    localStorageMock.setItem(
      'baci-cart-store-b-guest',
      JSON.stringify([{ ...product, id: 'store-b-item', quantity: 2 }])
    );

    const outcomes: string[] = [];
    const { rerender } = render(
      <StorefrontCartProvider awaitingTenantBinding merchantSlug={null}>
        <CartHarness onOutcome={(outcome) => outcomes.push(outcome)} />
      </StorefrontCartProvider>
    );

    expect(screen.getByTestId('hydrated')).toHaveTextContent('false');
    expect(screen.getByTestId('slug')).toHaveTextContent('null');
    expect(screen.getByTestId('ids')).toHaveTextContent('');

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    });
    expect(outcomes).toEqual(['rejected']);
    expect(screen.getByTestId('ids')).toHaveTextContent('');

    rerender(
      <StorefrontCartProvider
        awaitingTenantBinding={false}
        merchantSlug="store-b"
      >
        <CartHarness onOutcome={(outcome) => outcomes.push(outcome)} />
      </StorefrontCartProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId('hydrated')).toHaveTextContent('true')
    );
    expect(screen.getByTestId('slug')).toHaveTextContent('store-b');
    expect(screen.getByTestId('ids')).toHaveTextContent('store-b-item');

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    });
    expect(outcomes).toEqual(['rejected', 'applied']);
    expect(screen.getByTestId('ids')).toHaveTextContent('store-b-item,prod-1');
  });

  it('adopts shared cart cleanly once awaitingTenantBinding resolves with merchantId and slug', async () => {
    writeCartSessionHint(MERCHANT_B, '1');
    vi.mocked(fetchSharedCartSnapshot).mockResolvedValue({
      ok: true,
      snapshot: makeProviderSnapshot({
        cartId: 'shared-b',
        merchantId: MERCHANT_B,
        lines: [
          cartLine({ id: 'shared-line-1', item: { productId: 'prod-b' } }),
        ],
        version: 1,
      }),
      warnings: [],
    });

    const { rerender } = render(
      <StorefrontCartProvider
        awaitingTenantBinding
        merchantId={null}
        merchantSlug={null}
        sharedCartEnabled
      >
        <CartHarness onOutcome={vi.fn()} />
      </StorefrontCartProvider>
    );

    expect(screen.getByTestId('hydrated')).toHaveTextContent('false');
    expect(fetchSharedCartSnapshot).not.toHaveBeenCalled();

    rerender(
      <StorefrontCartProvider
        awaitingTenantBinding={false}
        merchantId={MERCHANT_B}
        merchantSlug="store-b"
        sharedCartEnabled
      >
        <CartHarness onOutcome={vi.fn()} />
      </StorefrontCartProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId('hydrated')).toHaveTextContent('true')
    );
    expect(screen.getByTestId('slug')).toHaveTextContent('store-b');
    expect(screen.getByTestId('shared')).toHaveTextContent('true');
    expect(screen.getByTestId('ids')).toHaveTextContent('prod-b');
  });

  it('suspends pre-populated shared delegation without retiring session or leaking cached lines while awaitingTenantBinding is true', async () => {
    const retireSpy = vi
      .spyOn(revokeClient, 'retireDeEnrolledCartDeviceSession')
      .mockImplementation(() => undefined);

    localStorageMock.setItem(
      'baci-cart-store-b-guest',
      JSON.stringify([{ ...product, id: 'cached-b-item', quantity: 1 }])
    );
    writeCartSessionHint(MERCHANT_B, '1');
    const resolvedSnapshot = makeProviderSnapshot({
      cartId: 'shared-b',
      merchantId: MERCHANT_B,
      lines: [cartLine({ id: 'shared-line-2', item: { productId: 'prod-b' } })],
      version: 2,
    });
    vi.mocked(fetchSharedCartSnapshot).mockResolvedValue({
      ok: true,
      snapshot: resolvedSnapshot,
      warnings: [],
    });
    vi.mocked(sendSharedCartCommand).mockResolvedValue({
      ok: true,
      snapshot: { ...resolvedSnapshot, version: 3 },
      replayed: false,
      warnings: [],
    });

    const { rerender } = render(
      <StorefrontCartProvider
        awaitingTenantBinding
        merchantId={MERCHANT_B}
        merchantSlug="store-b"
        sharedCartEnabled
      >
        <CartHarness onOutcome={vi.fn()} />
      </StorefrontCartProvider>
    );

    expect(screen.getByTestId('hydrated')).toHaveTextContent('false');
    expect(screen.getByTestId('ids')).toHaveTextContent('');
    expect(screen.getByTestId('command-port')).toHaveTextContent('false');
    expect(fetchSharedCartSnapshot).not.toHaveBeenCalled();
    expect(retireSpy).not.toHaveBeenCalled();

    rerender(
      <StorefrontCartProvider
        awaitingTenantBinding={false}
        merchantId={MERCHANT_B}
        merchantSlug="store-b"
        sharedCartEnabled
      >
        <CartHarness onOutcome={vi.fn()} />
      </StorefrontCartProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId('hydrated')).toHaveTextContent('true')
    );
    expect(screen.getByTestId('ids')).toHaveTextContent('prod-b');
    expect(screen.getByTestId('command-port')).toHaveTextContent('true');
    await waitFor(() => expect(sendSharedCartCommand).toHaveBeenCalledTimes(1));
    expect(retireSpy).not.toHaveBeenCalled();
    retireSpy.mockRestore();
  });

  it('defers de-enrollment retirement while awaitingTenantBinding is true and runs it only after binding settles with sharedCartEnabled false', async () => {
    const retireSpy = vi
      .spyOn(revokeClient, 'retireDeEnrolledCartDeviceSession')
      .mockImplementation(() => undefined);
    saveSharedCartImportReceipt('store-b', {
      cartId: 'shared-b',
      importedAt: '2026-11-28T00:00:00.000Z',
      lineCount: 1,
    });

    const { rerender } = render(
      <StorefrontCartProvider
        awaitingTenantBinding
        merchantId={MERCHANT_B}
        merchantSlug="store-b"
        sharedCartEnabled={false}
      >
        <CartHarness onOutcome={vi.fn()} />
      </StorefrontCartProvider>
    );

    expect(retireSpy).not.toHaveBeenCalled();

    rerender(
      <StorefrontCartProvider
        awaitingTenantBinding={false}
        merchantId={MERCHANT_B}
        merchantSlug="store-b"
        sharedCartEnabled={false}
      >
        <CartHarness onOutcome={vi.fn()} />
      </StorefrontCartProvider>
    );

    await waitFor(() => expect(retireSpy).toHaveBeenCalledTimes(1));
    expect(retireSpy).toHaveBeenCalledWith(
      'store-b',
      expect.objectContaining({ hasImportReceipt: true })
    );
    retireSpy.mockRestore();
  });
});
