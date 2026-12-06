import { jest } from '@jest/globals';

const mockMerchantSlug: { current: string } = {
  current: 'ogabassey',
};
jest.mock('@/lib/config', () => ({
  CONFIG: {
    get MERCHANT_SLUG() {
      return mockMerchantSlug.current;
    },
    get ENABLE_SMART_CART_PRO() {
      return true;
    },
  },
}));

jest.mock('../lib/storage', () => ({
  syncStorage: {
    getItem: jest.fn(() => null),
    setItem: jest.fn(),
    removeItem: jest.fn(),
  },
}));
jest.mock('expo-crypto', () => ({
  randomUUID: () => require('node:crypto').randomUUID(),
}));
jest.mock('@/lib/persist-checkout-generation', () => ({
  persistCheckoutGeneration: jest.fn(async () => undefined),
  persistCheckoutGenerationDetached: jest.fn(),
}));
jest.mock('@/lib/read-persisted-checkout-generation', () => ({
  readPersistedCheckoutGeneration: jest.fn(async () => null),
}));

import { resetCartLineSequence, useCartStore } from './cart-store';

describe('cart-store', () => {
  beforeEach(() => {
    resetCartLineSequence();
    useCartStore.setState({
      items: [],
      isLoading: false,
      lineSequence: 0,
      checkoutGeneration: 'legacy',
      cartWideNegotiationActive: false,
    });
    jest.clearAllMocks();
  });

  it('returns the requested insertion before a subscriber replaces it', () => {
    const unsubscribe = useCartStore.subscribe(({ items }) => {
      const added = items[0];
      if (added?.quantity === 1) {
        useCartStore.setState({ items: [{ ...added, quantity: 2 }] });
      }
    });

    try {
      const inserted = useCartStore.getState().addItem(
        {
          product_id: 'product-1',
          slug: 'redmi-note-14',
          name: 'Redmi Note 14',
          price: 220000,
          quantity: 1,
        },
        { returnLocalLine: true }
      );

      expect(inserted).toMatchObject({ quantity: 1 });
      expect(useCartStore.getState().items[0]).toMatchObject({ quantity: 2 });
      expect(inserted).not.toBe(useCartStore.getState().items[0]);
    } finally {
      unsubscribe();
    }
  });

  it('refreshes image and variant metadata when the same cart line is added again', () => {
    const { addItem } = useCartStore.getState();

    addItem({
      product_id: 'product-1',
      slug: 'redmi-note-14',
      variant_id: 'variant-128',
      name: 'Redmi Note 14',
      price: 220000,
      quantity: 1,
      image_url: undefined,
      color: undefined,
      storage: '128GB',
      condition: 'New',
    });

    addItem({
      product_id: 'product-1',
      slug: 'redmi-note-14',
      variant_id: 'variant-128',
      variant_attributes: {
        color: 'Midnight Black',
        storage: '128GB',
      },
      name: 'Redmi Note 14',
      price: 220000,
      quantity: 1,
      image_url: 'https://cdn.example.com/redmi-note-14-black.jpg',
      color: 'Midnight Black',
      storage: '128GB',
      condition: 'New',
      variant_name: '128GB / Midnight Black',
    });

    const [item] = useCartStore.getState().items;

    expect(item).toMatchObject({
      product_id: 'product-1',
      variant_id: 'variant-128',
      quantity: 2,
      image_url: 'https://cdn.example.com/redmi-note-14-black.jpg',
      color: 'Midnight Black',
      storage: '128GB',
      variant_name: '128GB / Midnight Black',
      variant_attributes: {
        color: 'Midnight Black',
        storage: '128GB',
      },
    });
  });

  it('keeps voucher awards as separate zero-price cart lines for the same SKU', () => {
    const { addItem } = useCartStore.getState();

    addItem({
      product_id: 'product-1',
      slug: 'redmi-note-14',
      variant_id: 'variant-128',
      name: 'Redmi Note 14',
      price: 220000,
      quantity: 2,
      color: 'Midnight Black',
      storage: '128GB',
      condition: 'New',
    });

    const firstVoucherItem = {
      product_id: 'product-1',
      slug: 'redmi-note-14',
      variant_id: 'variant-128',
      name: 'Redmi Note 14',
      price: 0,
      quantity: 3,
      color: 'Midnight Black',
      storage: '128GB',
      condition: 'New',
      voucher_token: 'voucher-token-1',
      voucher_award_id: 'voucher-award-1',
    };

    const secondVoucherItem = {
      ...firstVoucherItem,
      voucher_token: 'voucher-token-2',
      voucher_award_id: 'voucher-award-2',
    };

    addItem(firstVoucherItem);
    addItem(secondVoucherItem);

    const items = useCartStore.getState().items;

    expect(items).toHaveLength(3);
    expect(new Set(items.map((item) => item.id)).size).toBe(3);

    const paidLine = items.find((item) => item.price === 220000);
    expect(paidLine).toMatchObject({
      product_id: 'product-1',
      variant_id: 'variant-128',
      price: 220000,
      quantity: 2,
    });
    expect(paidLine).not.toHaveProperty('voucher_token');
    expect(paidLine).not.toHaveProperty('voucher_award_id');

    expect(items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          price: 0,
          quantity: 1,
          voucher_token: 'voucher-token-1',
          voucher_award_id: 'voucher-award-1',
        }),
        expect.objectContaining({
          price: 0,
          quantity: 1,
          voucher_token: 'voucher-token-2',
          voucher_award_id: 'voucher-award-2',
        }),
      ])
    );
  });

  it('keeps token-only voucher cart lines separate from paid SKU lines', () => {
    const { addItem } = useCartStore.getState();

    addItem({
      product_id: 'product-1',
      slug: 'redmi-note-14',
      variant_id: 'variant-128',
      name: 'Redmi Note 14',
      price: 220000,
      quantity: 1,
      color: 'Midnight Black',
      storage: '128GB',
      condition: 'New',
    });

    addItem({
      product_id: 'product-1',
      slug: 'redmi-note-14',
      variant_id: 'variant-128',
      name: 'Redmi Note 14',
      price: 0,
      quantity: 4,
      color: 'Midnight Black',
      storage: '128GB',
      condition: 'New',
      voucher_token: 'voucher-token-only',
    });

    const items = useCartStore.getState().items;

    expect(items).toHaveLength(2);
    expect(items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ price: 220000, quantity: 1 }),
        expect.objectContaining({
          price: 0,
          quantity: 1,
          voucher_token: 'voucher-token-only',
        }),
      ])
    );
  });

  it('keeps repeated adds of the same voucher entitlement on one cart line', () => {
    const { addItem } = useCartStore.getState();

    const voucherItem = {
      product_id: 'product-1',
      slug: 'redmi-note-14',
      variant_id: 'variant-128',
      name: 'Redmi Note 14',
      price: 0,
      quantity: 5,
      color: 'Midnight Black',
      storage: '128GB',
      condition: 'New',
      voucher_token: 'voucher-token-1',
      voucher_award_id: 'voucher-award-1',
    };

    addItem(voucherItem);
    addItem({
      ...voucherItem,
      image_url: 'https://cdn.example.com/redmi-note-14-black.jpg',
    });

    const items = useCartStore.getState().items;

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      image_url: 'https://cdn.example.com/redmi-note-14-black.jpg',
      price: 0,
      quantity: 1,
      voucher_token: 'voucher-token-1',
      voucher_award_id: 'voucher-award-1',
    });
  });

  it('reconciles stored cart prices by cart line id', () => {
    const { addItem, repriceItems } = useCartStore.getState();

    addItem({
      product_id: 'product-1',
      slug: 'redmi-note-14',
      variant_id: 'variant-128',
      name: 'Redmi Note 14',
      price: 220000,
      quantity: 1,
    });
    addItem({
      product_id: 'product-2',
      slug: 'iphone-13',
      name: 'iPhone 13',
      price: 390000,
      quantity: 1,
    });

    const [firstItem, secondItem] = useCartStore.getState().items;

    repriceItems({
      [firstItem.id]: 225000,
      'missing-line': 1000,
    });

    expect(useCartStore.getState().items).toEqual([
      expect.objectContaining({
        id: firstItem.id,
        price: 225000,
      }),
      expect.objectContaining({
        id: secondItem.id,
        price: 390000,
      }),
    ]);
  });
});

describe('canonical writer fencing', () => {
  it('routes every legacy mutation to its owner without editing confirmed display', async () => {
    const { installSharedCartWriter } = await import('./shared-cart-writer');
    const write = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const release = installSharedCartWriter({ write, onError: jest.fn() });
    const item = {
      id: 'confirmed',
      product_id: 'product-1',
      slug: 'phone',
      name: 'Phone',
      price: 10,
      quantity: 1,
    };
    useCartStore.setState({
      items: [item],
      checkoutGeneration: 'confirmed-generation',
    });
    try {
      const store = useCartStore.getState();
      store.addItem({ ...item, quantity: 2 });
      await store.removeItem(item.id);
      await store.updateQuantity(item.id, 3);
      await store.clearCart();
      store.applyNegotiatedPrice(item.id, 2);
      store.applyCartWideNegotiation(2);
      store.clearNegotiatedPrice(item.id);
      store.repriceItems({ [item.id]: 2 });
      store.toggleAssurance(item.id);
      await store.restoreItems([]);
      await store.advanceCheckoutGeneration();
      await Promise.resolve();
      expect(useCartStore.getState().items).toEqual([item]);
      expect(useCartStore.getState().checkoutGeneration).toBe(
        'confirmed-generation'
      );
      expect(write).toHaveBeenCalledTimes(11);
    } finally {
      release();
    }
  });

  it('keeps local Santa offer lines pinned to one unit across quantity increases and subsequent ordinary adds', async () => {
    useCartStore.setState({ items: [] });
    const store = useCartStore.getState();
    const added = store.addItem(
      {
        product_id: 'product-santa',
        slug: 'phone',
        name: 'Phone',
        price: 100_000,
        quantity: 1,
        max_quantity: 1,
        isSantaOffer: true,
        negotiatedPrice: 98_000,
        negotiationStatus: 'accepted',
      },
      { returnLocalLine: true }
    );
    if (!added) throw new Error('Expected added Santa item');
    await store.updateQuantity(added.id, 4);
    store.addItem({
      product_id: 'product-santa',
      slug: 'phone',
      name: 'Phone',
      price: 100_000,
      quantity: 2,
    });
    const lines = useCartStore.getState().items;
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      isSantaOffer: true,
      quantity: 1,
      negotiatedPrice: 98_000,
    });
    expect(lines[1]).toMatchObject({ quantity: 2 });
    expect(lines[1]?.negotiatedPrice).toBeUndefined();
  });
});
