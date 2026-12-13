import type { CartItem } from '@/stores/cart-store.types';

const mockAddItem = jest.fn();
const mockRemoveItem = jest.fn();
const mockForwardSharedCartWrite = jest.fn();
const mockHasSharedCartWriter = jest.fn();
const mockSharedCartWriterGeneration = jest.fn();
const mockShowCartToast = jest.fn();
const mockLoggerError = jest.fn();
const mockWarn = jest.fn();
let mockItems: CartItem[] = [];
let mockCartWideNegotiationActive = false;
let mockSharedCartRef: { merchantId: string; cartId: string } | undefined;

jest.mock('@/stores/cart-store', () => ({
  useCartStore: {
    getState: () => ({
      addItem: mockAddItem,
      removeItem: mockRemoveItem,
      items: mockItems,
      sharedCartRef: mockSharedCartRef,
      cartWideNegotiationActive: mockCartWideNegotiationActive,
    }),
  },
}));

jest.mock('@/stores/shared-cart-writer', () => ({
  forwardSharedCartWrite: (...args: unknown[]) =>
    mockForwardSharedCartWrite(...args),
  hasSharedCartWriter: () => mockHasSharedCartWriter(),
  sharedCartWriterGeneration: () => mockSharedCartWriterGeneration(),
}));

jest.mock('@/hooks/cart-notifications', () => ({
  showCartToast: (...args: unknown[]) => mockShowCartToast(...args),
}));

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({
    error: (...args: unknown[]) => mockLoggerError(...args),
    warn: (...args: unknown[]) => mockWarn(...args),
  }),
}));

jest.mock('./constants', () => ({
  API_BASE_URL: 'https://test.example',
  CHAT_REQUEST_TIMEOUT_MS: 1000,
  SANTA_MERCHANT_SLUG_HEADER: 'x-baci-santa-merchant-slug',
  STOREFRONT_MERCHANT_SLUG_HEADER: 'x-baci-storefront-slug',
}));

import { addSantaWishToCart, fulfilSantaCartActions } from './santa-cart';

const santaOfferId = '99999999-9999-4999-8999-999999999999';
const productId = '0c91a204-3305-4397-80a8-e5d9e28a703f';
const product = {
  id: productId,
  name: 'iPhone 15',
  price: 950_000,
  max_discount_percentage: 2,
  image: 'https://img/iphone.jpg',
  manage_stock: true,
  slug: 'iphone-15',
  stock: 5,
};

function currentOffer() {
  return {
    productId,
    santaOfferId,
    name: product.name,
    slug: product.slug,
    catalogPrice: product.price,
    grantedPrice: 931_000,
    currency: 'NGN',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
}

function mockLookup(
  found: unknown = product,
  resolvedMerchantSlug = 'ogabassey',
  responseCurrency: { currency?: unknown } = { currency: 'NGN' }
) {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    headers: new Headers({
      'x-baci-santa-merchant-slug': resolvedMerchantSlug,
    }),
    json: async () => ({ product: found, ...responseCurrency }),
  });
}

describe('Santa wish offer redemption', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    mockItems = [];
    mockCartWideNegotiationActive = false;
    mockSharedCartRef = undefined;
    mockForwardSharedCartWrite.mockReturnValue(null);
    mockHasSharedCartWriter.mockReturnValue(false);
    mockSharedCartWriterGeneration.mockReturnValue(0);
    mockAddItem.mockImplementation((item: Omit<CartItem, 'id'>) => {
      const added = { ...item, id: 'local-line' };
      mockItems = [...mockItems, added];
      return added;
    });
    mockRemoveItem.mockImplementation(async (id: string) => {
      mockItems = mockItems.filter((line) => line.id !== id);
    });
    mockLookup();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('adds one local cart line at the exact verified price in one write', async () => {
    expect(await addSantaWishToCart(currentOffer())).toBe(true);

    expect(mockAddItem).toHaveBeenCalledTimes(1);
    expect(mockAddItem).toHaveBeenCalledWith(
      expect.objectContaining({
        product_id: productId,
        slug: 'iphone-15',
        quantity: 1,
        price: 950_000,
        image_url: 'https://img/iphone.jpg',
        max_quantity: 1,
        isSantaOffer: true,
        santaOfferId,
        negotiatedPrice: 931_000,
        negotiationStatus: 'accepted',
      }),
      { returnLocalLine: true }
    );
    expect(mockShowCartToast).toHaveBeenCalledWith(
      expect.stringContaining('iPhone 15'),
      'success'
    );
  });

  it('sends the grant and both quoted amounts without a client deadline', async () => {
    await addSantaWishToCart(currentOffer());
    const [, request] = jest.mocked(global.fetch).mock.calls[0];
    expect(JSON.parse(String(request?.body))).toEqual({
      name: product.name,
      productId,
      santaOfferId,
      catalogPrice: product.price,
      grantedPrice: 931_000,
    });
  });

  it('rejects a missing grant before lookup', async () => {
    expect(
      await addSantaWishToCart({ ...currentOffer(), santaOfferId: undefined })
    ).toBe(false);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(mockAddItem).not.toHaveBeenCalled();
    expect(mockForwardSharedCartWrite).not.toHaveBeenCalled();
  });

  it('honors the server expiry even when the device clock considers the grant valid', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 409 });
    expect(await addSantaWishToCart(currentOffer())).toBe(false);
    expect(mockAddItem).not.toHaveBeenCalled();
    expect(mockForwardSharedCartWrite).not.toHaveBeenCalled();
  });

  it('rejects a matching sub-kobo catalog price before either cart write', async () => {
    const catalogPrice = 950_000.003;
    mockLookup({ ...product, price: catalogPrice });
    expect(
      await addSantaWishToCart({
        ...currentOffer(),
        catalogPrice,
        grantedPrice: 935_000,
      })
    ).toBe(false);
    expect(mockAddItem).not.toHaveBeenCalled();
    expect(mockForwardSharedCartWrite).not.toHaveBeenCalled();
  });

  it('passes the exact offer price through one canonical write and waits for confirmation', async () => {
    let confirm = () => {};
    const writing = new Promise<void>((resolve) => {
      confirm = resolve;
    });
    mockForwardSharedCartWrite.mockReturnValue(writing);
    const promise = addSantaWishToCart(currentOffer());

    await new Promise((resolve) => setImmediate(resolve));

    expect(mockShowCartToast).not.toHaveBeenCalled();
    expect(mockAddItem).not.toHaveBeenCalled();
    expect(mockForwardSharedCartWrite).toHaveBeenCalledTimes(1);
    const [write] = mockForwardSharedCartWrite.mock.calls[0];
    expect(write).toMatchObject({
      type: 'add',
      exclusiveOffer: expect.objectContaining({
        expiresAt: expect.any(String),
        currency: 'NGN',
      }),
      item: {
        santaOfferId,
        quantity: 1,
        negotiatedPrice: 931_000,
        negotiationStatus: 'accepted',
      },
    });
    mockItems.push({ ...write.item, id: 'server-line' });
    confirm();

    expect(await promise).toBe(true);
  });

  it('reports failure when the canonical response did not confirm the quoted price', async () => {
    mockForwardSharedCartWrite.mockImplementation(async ({ item }) => {
      mockItems.push({
        ...item,
        id: 'server-line',
        negotiatedPrice: undefined,
        negotiationStatus: 'rejected',
      });
    });

    expect(await addSantaWishToCart(currentOffer())).toBe(false);
    expect(mockAddItem).not.toHaveBeenCalled();
    expect(mockShowCartToast).not.toHaveBeenCalledWith(
      expect.any(String),
      'success'
    );
  });

  it('does not accept a voucher line returned by a shared cart writer', async () => {
    mockForwardSharedCartWrite.mockImplementation(async ({ item }) => {
      mockItems.push({ ...item, id: 'server-line', voucher_award_id: 'award' });
    });

    expect(await addSantaWishToCart(currentOffer())).toBe(false);
    expect(mockRemoveItem).not.toHaveBeenCalled();
  });

  it.each([
    { negotiatedPrice: 940_000 },
    { quantity: 2 },
    { negotiationStatus: 'pending' as const },
  ])('rolls back the exact newly inserted local line when it differs from the offer (%j)', async (mismatch) => {
    const previousLine = {
      id: 'previous',
      product_id: 'previous-product',
      slug: 'previous',
      name: 'Previous',
      price: 100,
      quantity: 1,
    };
    mockItems = [previousLine];
    mockAddItem.mockImplementationOnce((item: Omit<CartItem, 'id'>) => {
      const added = { ...item, ...mismatch, id: 'local-line' };
      mockItems = [...mockItems, added];
      return added;
    });

    expect(await addSantaWishToCart(currentOffer())).toBe(false);
    expect(mockRemoveItem).toHaveBeenCalledTimes(1);
    expect(mockRemoveItem).toHaveBeenCalledWith('local-line');
    expect(mockItems).toEqual([previousLine]);
  });

  it('does not roll back a shopper replacement of the inserted line', async () => {
    mockAddItem.mockImplementationOnce((item: Omit<CartItem, 'id'>) => {
      const inserted = { ...item, id: 'local-line' };
      const shopperUpdate = { ...inserted, quantity: 3 };
      mockItems = [shopperUpdate];
      return inserted;
    });

    expect(await addSantaWishToCart(currentOffer())).toBe(false);
    expect(mockRemoveItem).not.toHaveBeenCalled();
    expect(mockItems[0]?.quantity).toBe(3);
    expect(mockShowCartToast).toHaveBeenCalledWith(
      expect.stringContaining('Check the price in your cart'),
      'error'
    );
  });

  it('does not route a local rollback through a shared cart bound during the add', async () => {
    mockAddItem.mockImplementationOnce((item: Omit<CartItem, 'id'>) => {
      const inserted = { ...item, id: 'local-line', quantity: 2 };
      mockItems = [inserted];
      mockSharedCartRef = { merchantId: 'merchant', cartId: 'shared-cart' };
      mockHasSharedCartWriter.mockReturnValue(true);
      return inserted;
    });

    expect(await addSantaWishToCart(currentOffer())).toBe(false);
    expect(mockRemoveItem).not.toHaveBeenCalled();
  });

  it.each([
    ['a different ID', { ...product, id: 'another-product' }],
    ['a changed slug', { ...product, slug: 'another-product' }],
    ['a changed catalog price', { ...product, price: 975_000 }],
    ['a reduced discount ceiling', { ...product, max_discount_percentage: 1 }],
    ['a product that requires a variant', { ...product, has_variants: true }],
    ['a minimum order above one', { ...product, minimum_order_quantity: 2 }],
    ['no stock', { ...product, stock: 0 }],
    [
      'null management and no stock evidence',
      { ...product, manage_stock: null, stock: null },
    ],
    [
      'missing management and no stock evidence',
      { ...product, manage_stock: undefined, stock: undefined },
    ],
    ['no product', null],
    ['an invalid product record', { ...product, price: '950000' }],
  ])('declines %s without adding the product at full price', async (_name, found) => {
    mockLookup(found);
    expect(await addSantaWishToCart(currentOffer())).toBe(false);
    expect(mockAddItem).not.toHaveBeenCalled();
    expect(mockForwardSharedCartWrite).not.toHaveBeenCalled();
  });

  it.each([
    931_000.004, 931_000.006,
  ])('rejects a sub-kobo quote (%s) before either cart write', async (grantedPrice) => {
    expect(await addSantaWishToCart({ ...currentOffer(), grantedPrice })).toBe(
      false
    );
    expect(mockForwardSharedCartWrite).not.toHaveBeenCalled();
    expect(mockAddItem).not.toHaveBeenCalled();
  });

  it('honors whole kobo and a minimum order of one', async () => {
    mockLookup({ ...product, has_variants: false, minimum_order_quantity: 1 });
    expect(
      await addSantaWishToCart({ ...currentOffer(), grantedPrice: 931_000.01 })
    ).toBe(true);
    expect(mockItems[0]?.negotiatedPrice).toBe(931_000.01);
  });

  it('allows explicitly unmanaged stock without a count', async () => {
    mockLookup({ ...product, manage_stock: false, stock: null });

    expect(await addSantaWishToCart(currentOffer())).toBe(true);
    expect(mockAddItem).toHaveBeenCalledWith(
      expect.objectContaining({ isSantaOffer: true, max_quantity: 1 }),
      { returnLocalLine: true }
    );
  });

  it('does not let a wish overwrite or merge into an existing product line', async () => {
    mockItems.push({
      id: 'old-line',
      product_id: productId,
      slug: product.slug,
      name: product.name,
      price: product.price,
      quantity: 2,
    });

    expect(await addSantaWishToCart(currentOffer())).toBe(false);
    expect(mockAddItem).not.toHaveBeenCalled();
    expect(mockForwardSharedCartWrite).not.toHaveBeenCalled();
    expect(mockItems[0]).toMatchObject({
      id: 'old-line',
      quantity: 2,
      price: 950_000,
    });
  });

  it('declines an expired offer before looking up or adding a product', async () => {
    expect(
      await addSantaWishToCart({
        ...currentOffer(),
        expiresAt: '2026-01-01T00:00:00.000Z',
      })
    ).toBe(false);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(mockAddItem).not.toHaveBeenCalled();
  });

  it('does not overwrite a shared cart with a local add when the writer is unavailable', async () => {
    mockSharedCartRef = { merchantId: 'merchant', cartId: 'shared-cart' };
    expect(await addSantaWishToCart(currentOffer())).toBe(false);
    expect(mockAddItem).not.toHaveBeenCalled();
  });

  it('leaves a local cart-wide negotiated deal in place', async () => {
    mockCartWideNegotiationActive = true;
    expect(await addSantaWishToCart(currentOffer())).toBe(false);
    expect(mockAddItem).not.toHaveBeenCalled();
  });

  it('adds a duplicate offer at most once', async () => {
    const offer = currentOffer();
    await fulfilSantaCartActions({
      expectedMerchantSlug: 'ogabassey',
      resolvedMerchantSlug: 'ogabassey',
      offers: [offer, offer],
    });

    expect(mockAddItem).toHaveBeenCalledTimes(1);
  });

  it('explains why it will not try a second offer for the same item during an add', async () => {
    const offer = currentOffer();
    const adding = addSantaWishToCart(offer);

    expect(
      await addSantaWishToCart({
        ...offer,
        grantedPrice: 932_000,
        expiresAt: new Date(Date.now() + 120_000).toISOString(),
      })
    ).toBe(false);
    expect(await adding).toBe(true);
    expect(mockShowCartToast).toHaveBeenCalledWith(
      'Another Santa offer for this item is already being added.',
      'info'
    );
    expect(mockAddItem).toHaveBeenCalledTimes(1);
  });

  it('never attempts a lookup for an offer resolved by another storefront', async () => {
    await fulfilSantaCartActions({
      expectedMerchantSlug: 'ogabassey',
      resolvedMerchantSlug: 'winter-store',
      offers: [currentOffer()],
    });

    expect(global.fetch).not.toHaveBeenCalled();
    expect(mockAddItem).not.toHaveBeenCalled();
  });

  it('rejects a lookup resolved by another storefront', async () => {
    mockLookup(product, 'winter-store');
    expect(await addSantaWishToCart(currentOffer())).toBe(false);
    expect(mockWarn).toHaveBeenCalledWith(
      'Santa product lookup storefront mismatch'
    );
    expect(mockAddItem).not.toHaveBeenCalled();
  });

  it.each([
    ['changed currency at the same catalog price', { currency: 'USD' }],
    ['missing lookup currency', {}],
  ])('rejects %s before either cart writer is called', async (_name, response) => {
    mockLookup(product, 'ogabassey', response);

    expect(await addSantaWishToCart(currentOffer())).toBe(false);
    expect(mockAddItem).not.toHaveBeenCalled();
    expect(mockForwardSharedCartWrite).not.toHaveBeenCalled();
    expect(mockShowCartToast).toHaveBeenCalledWith(expect.any(String), 'error');
  });

  it('quietly handles an aborted transport', async () => {
    const error = new Error('Aborted');
    error.name = 'AbortError';
    global.fetch = jest.fn().mockRejectedValue(error);

    expect(await addSantaWishToCart(currentOffer())).toBe(false);
    expect(global.fetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(mockAddItem).not.toHaveBeenCalled();
    expect(mockLoggerError).not.toHaveBeenCalled();
    expect(mockShowCartToast).not.toHaveBeenCalled();
  });

  it.each([
    'headers',
    'JSON body',
  ] as const)('releases a product for retry if the lookup stalls at %s', async (phase) => {
    jest.useFakeTimers();
    const payload = { product, currency: 'NGN' };
    const response = {
      ok: true,
      status: 200,
      headers: new Headers({ 'x-baci-santa-merchant-slug': 'ogabassey' }),
      json: async () => payload,
    };
    let finishSlowLookup = () => {};
    const mockFetch = jest
      .fn()
      .mockImplementationOnce(() =>
        phase === 'headers'
          ? new Promise((resolve) => {
              finishSlowLookup = () => resolve(response);
            })
          : Promise.resolve({
              ...response,
              json: () =>
                new Promise((resolve) => {
                  finishSlowLookup = () => resolve(payload);
                }),
            })
      )
      .mockResolvedValue(response);
    global.fetch = mockFetch;
    const settled = jest.fn();
    const first = addSantaWishToCart(currentOffer()).then(settled);

    try {
      await jest.advanceTimersByTimeAsync(10_000);
      expect(settled).toHaveBeenCalledWith(false);
      expect(mockFetch.mock.calls[0][1].signal.aborted).toBe(true);
      expect(mockAddItem).not.toHaveBeenCalled();
      expect(mockForwardSharedCartWrite).not.toHaveBeenCalled();
      expect(mockShowCartToast).toHaveBeenCalledWith(
        expect.any(String),
        'error'
      );

      expect(await addSantaWishToCart(currentOffer())).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    } finally {
      finishSlowLookup();
      await first;
      await jest.advanceTimersByTimeAsync(0);
      jest.useRealTimers();
    }
    expect(mockAddItem).toHaveBeenCalledTimes(1);
    expect(mockForwardSharedCartWrite).toHaveBeenCalledTimes(1);
  });

  it('cancels promptly and quietly when the parent aborts a stalled lookup', async () => {
    jest.useFakeTimers();
    const parent = new AbortController();
    let failLookup = () => {};
    const mockFetch = jest.fn().mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          failLookup = () => reject(new Error('Late network failure'));
        })
    );
    global.fetch = mockFetch;
    const settled = jest.fn();
    const adding = addSantaWishToCart(currentOffer(), parent.signal).then(
      settled
    );

    try {
      parent.abort();
      await jest.advanceTimersByTimeAsync(0);
      expect(settled).toHaveBeenCalledWith(false);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          signal: expect.objectContaining({ aborted: true }),
        })
      );
      expect(mockAddItem).not.toHaveBeenCalled();
      expect(mockLoggerError).not.toHaveBeenCalled();
      expect(mockShowCartToast).not.toHaveBeenCalled();
    } finally {
      failLookup();
      await adding;
      jest.useRealTimers();
    }
  });
});
