import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MerchantContext } from '@/hooks/merchant/merchant-context';
import type { MerchantContextType } from '@/hooks/merchant/types';
import { useCart } from './cart-context';
import { clearCartStorage } from './cart-persistence';
import {
  bootstrapSharedCart,
  createSharedCart,
  fetchSharedCartProducts,
  fetchSharedCartSnapshot,
  sendSharedCartCommand,
} from './shared-cart-client';
import { StorefrontCartProvider } from './storefront-cart-provider';
import {
  PROVIDER_CART_ID as CART_ID,
  makeProviderCartLine as cartLine,
  createLocalStorageMock,
  PROVIDER_MERCHANT_ID as MERCHANT_ID,
  mockAdoptedProviderCart as mockAdopted,
  makeProviderProduct as product,
  resetCartSessionHintForTests,
  PROVIDER_SLUG as SLUG,
  makeProviderSnapshot as snapshot,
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
global.fetch = vi.fn();

function delegatedWrapper(extra: Record<string, unknown> = {}) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <StorefrontCartProvider
        enableSmartCartPro
        merchantId={MERCHANT_ID}
        merchantSlug={SLUG}
        sharedCartEnabled
        {...extra}
      >
        {children}
      </StorefrontCartProvider>
    );
  };
}

const localMerchant = {
  merchant: { slug: SLUG, payout_currency: 'NGN' },
  loading: false,
} as MerchantContextType;

function validateCalls(): string[] {
  return vi
    .mocked(global.fetch)
    .mock.calls.map(([url]) => String(url))
    .filter((url) => url.includes('/api/cart/validate'));
}

describe('StorefrontCartProvider shared-cart delegation', () => {
  beforeEach(() => {
    localStorageMock.clear();
    resetCartSessionHintForTests();
    vi.clearAllMocks();
    vi.mocked(fetchSharedCartProducts).mockResolvedValue(new Map());
    vi.mocked(global.fetch).mockResolvedValue(
      new Response(JSON.stringify({}), { status: 200 })
    );
  });

  afterEach(() => {
    resetCartSessionHintForTests();
    vi.useRealTimers();
  });

  it('keeps legacy carts fully local without enrollment', async () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <StorefrontCartProvider merchantSlug={SLUG}>
        {children}
      </StorefrontCartProvider>
    );
    const { result } = renderHook(() => useCart(), { wrapper });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    act(() => {
      result.current.addToCart(product(), 1);
    });

    expect(result.current.cart.map((line) => line.id)).toEqual(['prod-1']);
    expect(result.current.sharedCartEnabled).not.toBe(true);
    expect(fetchSharedCartSnapshot).not.toHaveBeenCalled();
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
    expect(bootstrapSharedCart).not.toHaveBeenCalled();
    expect(createSharedCart).not.toHaveBeenCalled();
  });

  function santaOffer() {
    return {
      santaOfferId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      productId: 'prod-1',
      slug: 'phone',
      name: 'Test Product',
      currency: 'NGN',
      catalogPrice: 100,
      grantedPrice: 98,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
  }

  const santaProduct = () => ({ ...product(), max_discount_percentage: 2 });

  it('rejects a Santa offer when the local cart has no merchant currency', async () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <StorefrontCartProvider merchantSlug={SLUG}>
        {children}
      </StorefrontCartProvider>
    );
    const { result } = renderHook(() => useCart(), { wrapper });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    act(() => {
      expect(
        result.current.addToCart(santaProduct(), 1, {
          santaOffer: santaOffer(),
        })
      ).toBe('rejected');
    });
    expect(result.current.cart).toEqual([]);
  });

  it('rejects a Santa offer in a delegated cart with a different currency', async () => {
    mockAdopted([], 3);
    vi.mocked(fetchSharedCartSnapshot).mockResolvedValue({
      ok: true,
      warnings: [],
      snapshot: snapshot({ currency: 'USD', version: 3 }),
    });
    const Provider = delegatedWrapper();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MerchantContext.Provider value={localMerchant}>
        <Provider>{children}</Provider>
      </MerchantContext.Provider>
    );
    const { result } = renderHook(() => useCart(), { wrapper });
    await waitFor(() => expect(result.current.sharedCartRef?.version).toBe(3));
    act(() => {
      expect(
        result.current.addToCart(santaProduct(), 1, {
          santaOffer: santaOffer(),
        })
      ).toBe('rejected');
    });
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
  });

  it('adds one Santa unit at the offered price in the local cart', async () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MerchantContext.Provider value={localMerchant}>
        <StorefrontCartProvider merchantSlug={SLUG}>
          {children}
        </StorefrontCartProvider>
      </MerchantContext.Provider>
    );
    const { result } = renderHook(() => useCart(), { wrapper });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    act(() => {
      expect(
        result.current.addToCart(santaProduct(), 2, {
          santaOffer: santaOffer(),
        })
      ).toBe('rejected');
      expect(
        result.current.addToCart(santaProduct(), 1, {
          santaOffer: santaOffer(),
        })
      ).toBe('applied');
    });
    expect(result.current.cart).toMatchObject([
      { quantity: 1, negotiatedPrice: 98, negotiationStatus: 'accepted' },
    ]);

    act(() => {
      expect(
        result.current.addToCart(santaProduct(), 1, {
          santaOffer: santaOffer(),
        })
      ).toBe('rejected');
    });
    expect(result.current.cart[0]?.quantity).toBe(1);
  });

  it('carries Santa’s price on the same delegated add command', async () => {
    mockAdopted([], 3);
    vi.mocked(fetchSharedCartProducts).mockResolvedValue(
      new Map([['prod-1', product()]])
    );
    vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
      ok: true,
      replayed: false,
      snapshot: snapshot({
        lines: [
          cartLine({
            lineTotalMinor: 9800,
            catalogUnitPriceMinor: 10000,
            unitPriceMinor: 9800,
            negotiatedUnitPriceMinor: 9800,
            negotiationStatus: 'accepted',
            isSantaOffer: true,
          }),
        ],
        version: 4,
      }),
      warnings: [],
    });
    const { result } = renderHook(() => useCart(), {
      wrapper: delegatedWrapper(),
    });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    act(() => {
      expect(
        result.current.addToCart(santaProduct(), 2, {
          santaOffer: santaOffer(),
        })
      ).toBe('rejected');
      expect(
        result.current.addToCart(santaProduct(), 1, {
          santaOffer: santaOffer(),
        })
      ).toBe('applied');
    });

    await waitFor(() => expect(sendSharedCartCommand).toHaveBeenCalledTimes(1));
    expect(vi.mocked(sendSharedCartCommand).mock.calls[0]?.[0]).toMatchObject({
      command: {
        item: { productId: 'prod-1' },
        quantity: 1,
        isSantaOffer: true,
        santaOfferId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        negotiatedUnitPriceMinor: 9800,
        negotiationStatus: 'accepted',
        type: 'add',
      },
    });
    await waitFor(() =>
      expect(result.current.cart[0]?.negotiatedPrice).toBe(98)
    );
    await waitFor(() => expect(result.current.sharedCartRef?.version).toBe(4));
    act(() => {
      expect(
        result.current.addToCart(santaProduct(), 1, {
          santaOffer: santaOffer(),
        })
      ).toBe('rejected');
    });
    expect(sendSharedCartCommand).toHaveBeenCalledOnce();
    expect(result.current.cart[0]?.quantity).toBe(1);
  });

  it.each([
    false,
    true,
  ])('removes only the rejected Santa line at its new version (concurrent edit %s)', async (concurrentEdit) => {
    const otherLine = cartLine({
      id: 'original-line',
      item: { productId: 'other' },
    });
    const rejectedLine = cartLine({
      id: 'new-santa-line',
      negotiatedUnitPriceMinor: 9800,
      negotiationStatus: 'pending',
    });
    mockAdopted([otherLine], 3);
    vi.mocked(fetchSharedCartProducts).mockResolvedValue(
      new Map([
        ['prod-1', product()],
        ['other', product({ id: 'other' })],
      ])
    );
    vi.mocked(sendSharedCartCommand)
      .mockResolvedValueOnce({
        ok: true,
        replayed: false,
        snapshot: snapshot({ lines: [otherLine, rejectedLine], version: 4 }),
        warnings: [],
      })
      .mockResolvedValueOnce(
        concurrentEdit
          ? {
              ok: false,
              code: 'version_conflict',
              retryable: false,
              snapshot: snapshot({
                lines: [
                  otherLine,
                  { ...rejectedLine, quantity: 2, lineTotalMinor: 20000 },
                ],
                version: 5,
              }),
            }
          : {
              ok: true,
              replayed: false,
              snapshot: snapshot({ lines: [otherLine], version: 5 }),
              warnings: [],
            }
      );
    const { result } = renderHook(() => useCart(), {
      wrapper: delegatedWrapper(),
    });
    await waitFor(() => expect(result.current.sharedCartRef?.version).toBe(3));
    const onSettled = vi.fn();

    act(() => {
      result.current.addToCart(santaProduct(), 1, {
        santaOffer: { ...santaOffer(), onSettled },
      });
    });

    await waitFor(() => expect(result.current.sharedCartRef?.version).toBe(5));
    expect(vi.mocked(sendSharedCartCommand).mock.calls[1]?.[0]).toMatchObject({
      expectedVersion: 4,
      command: { type: 'remove', lineId: 'new-santa-line' },
    });
    expect(sendSharedCartCommand).toHaveBeenCalledTimes(2);
    expect(result.current.cart.map((line) => line.id)).toEqual(
      concurrentEdit ? ['other', 'prod-1'] : ['other']
    );
    expect(onSettled).toHaveBeenCalledOnce();
    expect(onSettled).toHaveBeenCalledWith('rejected');
  });

  it.each([
    'invalid_item',
    'version_conflict',
  ] as const)('tells Santa chat when a delegated add is rejected (%s)', async (code) => {
    mockAdopted([], 3);
    vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
      ok: false,
      code,
      retryable: false,
      snapshot:
        code === 'version_conflict'
          ? snapshot({ lines: [cartLine()], version: 4 })
          : null,
    });
    const { result } = renderHook(() => useCart(), {
      wrapper: delegatedWrapper(),
    });
    await waitFor(() => expect(result.current.sharedCartRef?.version).toBe(3));
    const onSettled = vi.fn();
    act(() => {
      result.current.addToCart(santaProduct(), 1, {
        santaOffer: { ...santaOffer(), onSettled },
      });
    });
    await waitFor(() => expect(onSettled).toHaveBeenCalledWith('rejected'));
    expect(onSettled).toHaveBeenCalledOnce();
    expect(sendSharedCartCommand).toHaveBeenCalledOnce();
  });

  it('stays legacy when the enrollment flag is missing', async () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <StorefrontCartProvider merchantId={MERCHANT_ID} merchantSlug={SLUG}>
        {children}
      </StorefrontCartProvider>
    );
    const { result } = renderHook(() => useCart(), { wrapper });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    act(() => {
      result.current.addToCart(product(), 1);
    });

    expect(result.current.cart).toHaveLength(1);
    expect(result.current.sharedCartEnabled).not.toBe(true);
    expect(fetchSharedCartSnapshot).not.toHaveBeenCalled();
  });

  it('adopts the server snapshot for enrolled merchants', async () => {
    mockAdopted();
    vi.mocked(fetchSharedCartProducts).mockResolvedValue(
      new Map([['prod-1', product()]])
    );
    const { result } = renderHook(() => useCart(), {
      wrapper: delegatedWrapper(),
    });

    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    // Hydration flips on the cache seed; the adopted snapshot lands after.
    await waitFor(() => expect(result.current.cart).toHaveLength(1));

    expect(result.current.sharedCartEnabled).toBe(true);
    expect(result.current.syncStatus).toBe('synced');
    expect(result.current.cart.map((line) => line.id)).toEqual(['prod-1']);
    expect(result.current.cart[0]?.name).toBe('Phone');
    expect(result.current.cartCount).toBe(1);
    expect(result.current.cartTotal).toBe(100);
  });

  it('does not announce an upsell for a delegated add at the quantity cap', async () => {
    mockAdopted([cartLine({ quantity: 10, lineTotalMinor: 100000 })]);
    vi.mocked(fetchSharedCartProducts).mockResolvedValue(
      new Map([['prod-1', product()]])
    );
    const { result } = renderHook(() => useCart(), {
      wrapper: delegatedWrapper(),
    });
    await waitFor(() => expect(result.current.cart).toHaveLength(1));
    expect(result.current.cart[0]?.quantity).toBe(10);

    act(() => {
      result.current.addToCart(product(), 1);
    });

    expect(result.current.lastAddedProduct).toBeNull();
    expect(result.current.showUpsell).toBe(false);
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
  });

  it('restarts delegated adoption after an external session clear', async () => {
    mockAdopted();
    const { result } = renderHook(() => useCart(), {
      wrapper: delegatedWrapper(),
    });
    await waitFor(() => expect(result.current.sharedCartRef).not.toBeNull());
    const reads = vi.mocked(fetchSharedCartSnapshot).mock.calls.length;
    vi.mocked(fetchSharedCartSnapshot).mockResolvedValue({
      ok: false,
      code: 'not_found',
      retryable: false,
      snapshot: null,
    });
    act(() => clearCartStorage(SLUG));
    await waitFor(() =>
      expect(fetchSharedCartSnapshot).toHaveBeenCalledTimes(reads + 1)
    );
    await waitFor(() => expect(result.current.sharedCartRef).toBeNull());
  });

  it('exposes the shared cart ref and refresh for checkout binding', async () => {
    mockAdopted();
    vi.mocked(fetchSharedCartProducts).mockResolvedValue(
      new Map([['prod-1', product()]])
    );
    const { result } = renderHook(() => useCart(), {
      wrapper: delegatedWrapper(),
    });

    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    await waitFor(() => expect(result.current.cart).toHaveLength(1));

    expect(result.current.sharedCartRef).toEqual({
      cartId: CART_ID,
      version: 3,
    });
    expect(typeof result.current.refreshSharedCart).toBe('function');
  });

  it('leaves the shared cart ref empty in legacy mode', async () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <StorefrontCartProvider merchantId={MERCHANT_ID} merchantSlug={SLUG}>
        {children}
      </StorefrontCartProvider>
    );
    const { result } = renderHook(() => useCart(), { wrapper });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    expect(result.current.sharedCartEnabled).not.toBe(true);
    expect(result.current.sharedCartRef ?? null).toBeNull();
  });

  it('sends versioned commands for delegated actions', async () => {
    mockAdopted([], 3);
    vi.mocked(sendSharedCartCommand).mockResolvedValue({
      ok: true,
      replayed: false,
      snapshot: snapshot({ lines: [cartLine()], version: 4 }),
      warnings: [],
    });
    const { result } = renderHook(() => useCart(), {
      wrapper: delegatedWrapper(),
    });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    act(() => {
      result.current.addToCart(product({ id: 'prod-1' }), 1);
    });

    // Optimistic feedback lands before the round trip.
    expect(result.current.cart.map((line) => line.id)).toEqual(['prod-1']);
    await waitFor(() => expect(sendSharedCartCommand).toHaveBeenCalledTimes(1));
    // No cartId travels: the server resolves the cart from the session proof.
    expect(vi.mocked(sendSharedCartCommand).mock.calls[0]?.[0]).toMatchObject({
      command: { item: { productId: 'prod-1' }, type: 'add' },
      expectedVersion: 3,
      operationId: expect.any(String),
    });
  });

  it('resolves default variants before delegating the add', async () => {
    mockAdopted([], 3);
    vi.mocked(sendSharedCartCommand).mockResolvedValue({
      ok: true,
      replayed: false,
      snapshot: snapshot({ lines: [], version: 4 }),
      warnings: [],
    });
    const skuMatrixProduct = product({
      has_variants: true,
      id: 'iphone-15',
      manage_stock: true,
      price: 900000,
      variants: [
        {
          attributes: {
            color: 'Black',
            sim_type: 'eSIM Only',
            storage: '128GB',
          },
          condition: 'open_box',
          id: 'iphone15-openbox-128-black-esim',
          merchant_id: MERCHANT_ID,
          price_override: 829000,
          product_id: 'iphone-15',
          stock_quantity: 3,
        },
      ],
    });
    const { result } = renderHook(() => useCart(), {
      wrapper: delegatedWrapper(),
    });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    act(() => {
      result.current.addToCart(skuMatrixProduct, 1);
    });

    await waitFor(() => expect(sendSharedCartCommand).toHaveBeenCalledTimes(1));
    expect(vi.mocked(sendSharedCartCommand).mock.calls[0]?.[0]).toMatchObject({
      command: {
        item: expect.objectContaining({
          variantId: 'iphone15-openbox-128-black-esim',
        }),
        type: 'add',
      },
    });
  });

  it('blocks variant products without a resolved variant in delegated mode', async () => {
    mockAdopted([], 3);
    const { result } = renderHook(() => useCart(), {
      wrapper: delegatedWrapper(),
    });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    act(() => {
      result.current.addToCart(product({ has_variants: true }), 1);
    });

    expect(result.current.cart).toHaveLength(0);
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
  });

  it('applies per-line negotiation through server repricing', async () => {
    mockAdopted();
    vi.mocked(fetchSharedCartProducts).mockResolvedValue(
      new Map([['prod-1', product()]])
    );
    vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
      ok: true,
      replayed: false,
      snapshot: snapshot({
        lines: [
          cartLine({
            lineTotalMinor: 7500,
            negotiatedUnitPriceMinor: 7500,
            negotiationStatus: 'accepted',
          }),
        ],
        version: 4,
      }),
      warnings: [],
    });
    const { result } = renderHook(() => useCart(), {
      wrapper: delegatedWrapper(),
    });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    await waitFor(() => expect(result.current.cart[0]?.id).toBe('prod-1'));
    // Adopted lines carry the server line ID as their cart identity.
    const cartItemId = result.current.cart[0]?.cartItemId ?? '';
    expect(cartItemId).toBe('line-1');

    act(() => {
      result.current.applyNegotiatedPrice?.(cartItemId, 75);
    });

    // One atomic in-place reprice replaces the old remove-plus-add pair.
    await waitFor(() => expect(sendSharedCartCommand).toHaveBeenCalledTimes(1));
    expect(vi.mocked(sendSharedCartCommand).mock.calls[0]?.[0]).toMatchObject({
      command: {
        lineId: 'line-1',
        negotiatedUnitPriceMinor: 7500,
        type: 'set_negotiated_price',
      },
    });
    await waitFor(() =>
      expect(result.current.cart[0]?.negotiatedPrice).toBe(75)
    );
  });

  it('applies cart-wide negotiation as proportional server reprices', async () => {
    mockAdopted(
      [
        cartLine({ id: 'line-1', lineTotalMinor: 10000 }),
        cartLine({
          id: 'line-2',
          item: { productId: 'prod-2' },
          lineTotalMinor: 30000,
          quantity: 1,
          unitPriceMinor: 30000,
        }),
      ],
      3
    );
    vi.mocked(fetchSharedCartProducts).mockResolvedValue(
      new Map([
        ['prod-1', product()],
        ['prod-2', product({ id: 'prod-2', name: 'Charger', price: 300 })],
      ])
    );
    // Stateful responses: every reconciliation keeps both lines live so the
    // later in-place reprices still resolve their line targets. A static
    // empty snapshot would strand the queue on a stale-target failure.
    const liveLines = [
      cartLine({ id: 'line-1', lineTotalMinor: 10000 }),
      cartLine({
        id: 'line-2',
        item: { productId: 'prod-2' },
        lineTotalMinor: 30000,
        quantity: 1,
        unitPriceMinor: 30000,
      }),
    ];
    let version = 3;
    vi.mocked(sendSharedCartCommand).mockImplementation(async () => {
      version += 1;
      return {
        ok: true,
        replayed: false,
        snapshot: snapshot({ lines: liveLines, version }),
        warnings: [],
      };
    });
    const { result } = renderHook(() => useCart(), {
      wrapper: delegatedWrapper(),
    });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    await waitFor(() => expect(result.current.cart).toHaveLength(2));

    act(() => {
      result.current.applyCartWideNegotiation?.(200);
    });

    // Two lines, one atomic in-place reprice each.
    await waitFor(() => expect(sendSharedCartCommand).toHaveBeenCalledTimes(2));
    const reprices = vi
      .mocked(sendSharedCartCommand)
      .mock.calls.map((call) => call[0]?.command)
      .filter((command) => command?.type === 'set_negotiated_price');
    expect(reprices).toHaveLength(2);
    // ₦400 of cart repriced to ₦200: each line halves.
    expect(reprices[0]).toMatchObject({ negotiatedUnitPriceMinor: 5000 });
    expect(reprices[1]).toMatchObject({ negotiatedUnitPriceMinor: 15000 });
    expect(result.current.cartWideNegotiationActive).toBe(true);
  });

  it('toggles assurance in the display and persists it while delegated', async () => {
    mockAdopted();
    vi.mocked(fetchSharedCartProducts).mockResolvedValue(
      new Map([['prod-1', product()]])
    );
    const { result } = renderHook(() => useCart(), {
      wrapper: delegatedWrapper(),
    });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    await waitFor(() => expect(result.current.cart[0]?.id).toBe('prod-1'));
    const cartItemId = result.current.cart[0]?.cartItemId ?? '';

    act(() => {
      result.current.toggleAssurance?.(cartItemId);
    });

    expect(result.current.cart[0]?.hasAssurance).toBe(true);
    expect(sendSharedCartCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        command: {
          hasAssurance: true,
          lineId: 'line-1',
          type: 'set_assurance',
        },
      }),
      'ogabassey'
    );
  });

  it('keeps merchant identity on delegated clear', async () => {
    mockAdopted();
    vi.mocked(sendSharedCartCommand).mockResolvedValue({
      ok: true,
      replayed: false,
      snapshot: snapshot({ lines: [], version: 4 }),
      warnings: [],
    });
    const { result } = renderHook(() => useCart(), {
      wrapper: delegatedWrapper(),
    });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    act(() => {
      result.current.clearCart();
    });

    await waitFor(() => expect(sendSharedCartCommand).toHaveBeenCalledTimes(1));
    expect(vi.mocked(sendSharedCartCommand).mock.calls[0]?.[0]).toMatchObject({
      command: { type: 'clear' },
    });
    expect(result.current.merchantSlug).toBe(SLUG);
    expect(result.current.sharedCartEnabled).toBe(true);
  });

  it('fences the old merchant session when the slug switches away', async () => {
    localStorageMock.setItem(
      'baci-cart-second-guest',
      JSON.stringify([{ ...product(), id: 'second', quantity: 1 }])
    );
    mockAdopted([cartLine()], 3);
    vi.mocked(fetchSharedCartProducts).mockResolvedValue(
      new Map([['prod-1', product()]])
    );
    let resolveSend!: (
      value: Awaited<ReturnType<typeof sendSharedCartCommand>>
    ) => void;
    vi.mocked(sendSharedCartCommand).mockReturnValue(
      new Promise((resolve) => {
        resolveSend = resolve;
      })
    );
    const { result } = renderHook(() => useCart(), {
      wrapper: delegatedWrapper(),
    });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    await waitFor(() => expect(result.current.cart).toHaveLength(1));

    // Queue a command, then switch to an unenrolled merchant before it lands.
    act(() => {
      result.current.addToCart(product({ id: 'prod-9' }), 1);
    });
    expect(sendSharedCartCommand).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.setMerchantSlug('second');
    });
    await waitFor(() => expect(result.current.merchantSlug).toBe('second'));
    expect(result.current.sharedCartEnabled).not.toBe(true);
    expect(result.current.cart.map((line) => line.id)).toEqual(['second']);

    await act(async () => {
      resolveSend({
        ok: true,
        replayed: false,
        snapshot: snapshot({
          lines: [cartLine(), cartLine({ id: 'line-9' })],
          version: 4,
        }),
        warnings: [],
      });
      await Promise.resolve();
    });

    // The late first-merchant response never touches the second cart.
    expect(result.current.cart.map((line) => line.id)).toEqual(['second']);
  });

  it('re-delegates when the slug switches back to the enrolled merchant', async () => {
    mockAdopted([cartLine()], 3);
    vi.mocked(fetchSharedCartProducts).mockResolvedValue(
      new Map([['prod-1', product()]])
    );
    const { result } = renderHook(() => useCart(), {
      wrapper: delegatedWrapper(),
    });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    await waitFor(() => expect(result.current.cart).toHaveLength(1));
    expect(fetchSharedCartSnapshot).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.setMerchantSlug('second');
    });
    await waitFor(() => expect(result.current.merchantSlug).toBe('second'));
    expect(result.current.sharedCartEnabled).not.toBe(true);

    act(() => {
      result.current.setMerchantSlug(SLUG);
    });
    await waitFor(() => expect(result.current.sharedCartEnabled).toBe(true));
    expect(fetchSharedCartSnapshot).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(result.current.cart).toHaveLength(1));
  });

  it('validates legacy carts but never delegated carts', async () => {
    const legacyWrapper = ({ children }: { children: ReactNode }) => (
      <StorefrontCartProvider merchantSlug={SLUG}>
        {children}
      </StorefrontCartProvider>
    );
    const legacy = renderHook(() => useCart(), { wrapper: legacyWrapper });
    await waitFor(() => expect(legacy.result.current.isHydrated).toBe(true));

    vi.useFakeTimers();
    // Separate acts: the validation effect schedules its debounce only
    // after the add's render commits.
    await act(async () => {
      legacy.result.current.addToCart(product(), 1);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
      // The debounce starts a dynamic import before validation can issue a request.
      await vi.dynamicImportSettled();
    });
    expect(validateCalls()).toHaveLength(1);
    legacy.unmount();
    vi.useRealTimers();
    vi.mocked(global.fetch).mockClear();

    mockAdopted([], 3);
    vi.mocked(sendSharedCartCommand).mockResolvedValue({
      ok: true,
      replayed: false,
      snapshot: snapshot({ lines: [], version: 4 }),
      warnings: [],
    });
    const delegated = renderHook(() => useCart(), {
      wrapper: delegatedWrapper(),
    });
    await waitFor(() => expect(delegated.result.current.isHydrated).toBe(true));

    vi.useFakeTimers();
    await act(async () => {
      delegated.result.current.addToCart(product({ id: 'prod-9' }), 1);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
      await vi.dynamicImportSettled();
    });
    expect(validateCalls()).toHaveLength(0);
    delegated.unmount();
  });
});
it('clears parked legacy lines and fences shared responses when enrollment is rolled back', async () => {
  window.localStorage.clear();
  window.localStorage.setItem(
    `baci-cart-${SLUG}-guest`,
    JSON.stringify([{ ...product(), cartItemId: 'legacy', quantity: 2 }])
  );
  vi.mocked(fetchSharedCartSnapshot).mockResolvedValue({
    ok: true,
    snapshot: snapshot(),
    warnings: [],
  });
  vi.mocked(fetchSharedCartProducts).mockResolvedValue(new Map());
  let enabled = false;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StorefrontCartProvider
      merchantSlug={SLUG}
      merchantId={MERCHANT_ID}
      sharedCartEnabled={enabled}
    >
      {children}
    </StorefrontCartProvider>
  );
  const { result, rerender } = renderHook(() => useCart(), { wrapper });
  await waitFor(() => expect(result.current.isHydrated).toBe(true));
  expect(result.current.cart).toHaveLength(1);
  enabled = true;
  rerender();
  await waitFor(() => expect(result.current.sharedCartRef).toBeTruthy());
  enabled = false;
  rerender();
  expect(result.current.cart).toEqual([]);
  expect(result.current.isHydrated).toBe(true);
});
