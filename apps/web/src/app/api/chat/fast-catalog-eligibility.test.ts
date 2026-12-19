import { describe, expect, it } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { selectFastCatalogProducts } from './fast-catalog-eligibility';

const phone: ChatProductResult = {
  brand: 'Apple',
  category: 'Smartphones',
  description: null,
  has_variants: true,
  id: 'phone-1',
  image_url: null,
  manage_stock: false,
  name: 'iPhone 16',
  price: 100_000,
  slug: 'iphone-16',
  status: 'active',
  stock: 0,
  variant_model: 'sku_matrix',
};

const variants = [
  {
    id: 'wifi',
    product_id: 'phone-1',
    attributes: { sim_type: 'Wi-Fi Only' },
    price_override: 100_000,
    stock_quantity: 1,
  },
  {
    id: 'cellular',
    product_id: 'phone-1',
    attributes: { sim_type: 'Physical SIM' },
    price_override: 200_000,
    stock_quantity: 1,
  },
];

describe('selectFastCatalogProducts', () => {
  it('does not use a Wi-Fi-only option to satisfy an ordinary phone budget', () => {
    expect(
      selectFastCatalogProducts([phone], variants, {
        isPhoneCategory: true,
        maxPrice: 150_000,
        wifiOnly: false,
      })
    ).toEqual([]);
  });

  it('recognizes WiFi-only connectivity without confusing WiFi plus cellular', () => {
    const choices = [
      { ...variants[0], attributes: { connectivity: 'WiFi' } },
      { ...variants[1], attributes: { connectivity: 'WiFi+Cellular' } },
    ];
    expect(
      selectFastCatalogProducts([phone], choices, {
        isPhoneCategory: true,
        maxPrice: 150000,
        wifiOnly: false,
      })
    ).toEqual([]);
    expect(
      selectFastCatalogProducts([phone], choices, {
        isPhoneCategory: true,
        maxPrice: 150000,
        wifiOnly: true,
      })
    ).toEqual([phone]);
    expect(
      selectFastCatalogProducts([phone], choices, {
        isPhoneCategory: true,
        maxPrice: 250000,
        wifiOnly: false,
      })
    ).toEqual([phone]);
    const conflicting = [
      {
        ...variants[0],
        attributes: { connectivity: 'WiFi', sim_type: 'Physical SIM' },
      },
    ];
    expect(
      selectFastCatalogProducts([phone], conflicting, {
        isPhoneCategory: true,
        wifiOnly: true,
      })
    ).toEqual([]);
  });

  it('uses parent SIM specifications for a simple WiFi-only phone', () => {
    const simple = {
      ...phone,
      has_variants: false,
      variant_model: 'legacy',
      manage_stock: false,
    };
    const options = {
      isPhoneCategory: true,
      parentWifiOnlyIds: new Set([phone.id]),
    };
    expect(
      selectFastCatalogProducts([simple], [], { ...options, wifiOnly: false })
    ).toEqual([]);
    expect(
      selectFastCatalogProducts([simple], [], { ...options, wifiOnly: true })
    ).toEqual([simple]);
  });

  it('inherits a WiFi-only parent specification only when the variant has no connectivity value', () => {
    const opts = {
      isPhoneCategory: true,
      parentWifiOnlyIds: new Set([phone.id]),
      wifiOnly: true,
    };
    expect(
      selectFastCatalogProducts(
        [phone],
        [{ ...variants[0], attributes: { storage: '128 GB' } }],
        opts
      )
    ).toEqual([phone]);
    expect(
      selectFastCatalogProducts(
        [phone],
        [{ ...variants[0], attributes: { connectivity: 'WiFi+Cellular' } }],
        opts
      )
    ).toEqual([]);
    expect(
      selectFastCatalogProducts(
        [phone],
        [{ ...variants[0], attributes: { connectivity: 'WiFi+Cellular' } }],
        { ...opts, wifiOnly: false }
      )
    ).toEqual([phone]);
  });

  it('keeps a phone family when a cellular option meets the budget', () => {
    expect(
      selectFastCatalogProducts([phone], variants, {
        isPhoneCategory: true,
        maxPrice: 250_000,
        wifiOnly: false,
      })
    ).toEqual([phone]);
  });

  it('allows a Wi-Fi-only phone when the customer explicitly requests it', () => {
    expect(
      selectFastCatalogProducts([phone], variants, {
        isPhoneCategory: true,
        maxPrice: 150_000,
        wifiOnly: true,
      })
    ).toEqual([phone]);
  });

  it('does not invent eligibility when variant data is missing or belongs to another product', () => {
    expect(
      selectFastCatalogProducts(
        [phone],
        [{ ...variants[1], product_id: 'other' }],
        {
          isPhoneCategory: true,
          wifiOnly: false,
        }
      )
    ).toEqual([]);
  });

  it('does not recommend an unavailable managed product', () => {
    expect(
      selectFastCatalogProducts(
        [
          {
            ...phone,
            has_variants: false,
            variant_model: 'legacy',
            manage_stock: true,
            stock: 0,
          },
        ],
        [],
        {
          isPhoneCategory: true,
          wifiOnly: false,
        }
      )
    ).toEqual([]);
  });

  it('does not guess a selectable condition offer without its price and stock', () => {
    expect(
      selectFastCatalogProducts(
        [{ ...phone, has_condition_offers: true }],
        variants,
        {
          isPhoneCategory: true,
          maxPrice: 250_000,
          wifiOnly: false,
        }
      )
    ).toEqual([]);
  });

  it('excludes a phone explicitly named Wi-Fi only from normal recommendations', () => {
    expect(
      selectFastCatalogProducts(
        [{ ...phone, name: 'iPhone 16 Wi-Fi Only' }],
        variants,
        {
          isPhoneCategory: true,
          wifiOnly: false,
        }
      )
    ).toEqual([]);
  });

  it('distinguishes a strict upper limit from an inclusive maximum', () => {
    const options = {
      isPhoneCategory: true,
      maxPrice: 200_000,
      wifiOnly: false,
    };
    expect(
      selectFastCatalogProducts([phone], variants, {
        ...options,
        exclusiveMaxPrice: true,
      })
    ).toEqual([]);
    expect(
      selectFastCatalogProducts([phone], variants, {
        ...options,
        exclusiveMaxPrice: false,
      })
    ).toEqual([phone]);
  });
});

describe('merchant offer selection', () => {
  const parent = { ...phone, manage_stock: true, price: 980000, stock: 0 };
  const first = {
    ...variants[0],
    attributes: { Color: 'Blue', Storage: '128GB' },
    price_override: '105000',
    stock_quantity: 3,
  };
  const second = {
    ...variants[1],
    attributes: { color: 'Black', storage: '256GB' },
    price_override: 80000,
    stock_quantity: 0,
  };
  it('binds the card price, budget and stock to one purchasable variant', async () => {
    const { merchantOffer } = await import('./merchant-offer');
    const pick = (amount: number, exclusive: boolean) =>
      merchantOffer(parent, [first, second], { limit: { amount, exclusive } });
    expect(pick(105000, false)).toMatchObject({
      price: 105000,
      stock: 3,
      has_variants: true,
    });
    expect(pick(105000, true)).toBeUndefined();
    expect(pick(95000, false)).toBeUndefined();
    expect(
      merchantOffer({ ...parent, price: 1, stock: 100 }, [second], {})
    ).toBeUndefined();
    expect(
      merchantOffer({ ...parent, minimum_order_quantity: 2 }, [first], {
        limit: { amount: 200000, exclusive: false },
      })
    ).toBeUndefined();
    expect(
      merchantOffer({ ...parent, minimum_order_quantity: 4 }, [first], {})
    ).toBeUndefined();
  });
  it('does not mix attributes, inventory or listing IDs', async () => {
    const { merchantOffer } = await import('./merchant-offer');
    const pick = (color: string, gb: number) =>
      merchantOffer(
        parent,
        [
          first,
          second,
          { ...second, product_id: 'different', stock_quantity: 3 },
          { ...second, is_active: false, stock_quantity: 2 },
        ],
        { selection: { colors: [color], storage: [gb], conditions: [] } }
      );
    expect(pick('blue', 128)?.price).toBe(105000);
    expect(pick('blue', 256)).toBeUndefined();
    expect(pick('black', 256)).toBeUndefined();
  });
});
it('uses storefront connectivity policy for parent and variant offers', async () => {
  const { merchantOffer } = await import('./merchant-offer');
  expect(
    merchantOffer(phone, variants, {
      limit: { amount: 150000, exclusive: false },
    })
  ).toBeUndefined();
  expect(merchantOffer(phone, variants, {})?.price).toBe(200000);
  expect(merchantOffer(phone, variants, { wifiOnly: true })?.price).toBe(
    100000
  );
  const parent = { ...phone, wifi_only: true };
  const inherited = [{ ...variants[0], attributes: {} }];
  expect(merchantOffer(parent, inherited, {})).toBeUndefined();
  expect(merchantOffer(parent, inherited, { wifiOnly: true })?.price).toBe(
    100000
  );
  expect(merchantOffer(parent, variants, {})).toMatchObject({
    price: 200000,
    wifi_only: false,
  });
  expect(merchantOffer(phone, variants, { wifiOnly: true })).toMatchObject({
    price: 100000,
    wifi_only: true,
  });
  expect(
    merchantOffer({ ...parent, name: 'iPhone 16 Wi-Fi Only' }, variants, {})
  ).toBeUndefined();
});
it.each([
  'iPad Pro',
  'Google Pixel Tablet',
])('respects the declared tablet category for %s', async (name) => {
  const { merchantOffer } = await import('./merchant-offer');
  const tablet = {
    ...phone,
    name,
    category: 'Tablets',
    wifi_only: true,
    has_variants: false,
    variant_model: 'legacy',
  };
  expect(merchantOffer(tablet, [], {})).toBe(tablet);
  expect(merchantOffer(tablet, [], { wifiOnly: false })).toBeUndefined();
  expect(
    merchantOffer(
      { ...tablet, has_variants: true, variant_model: 'sku_matrix' },
      variants,
      { wifiOnly: false }
    )?.price
  ).toBe(200000);
  expect(merchantOffer(tablet, [], { wifiOnly: true })).toBe(tablet);
  expect(
    merchantOffer({ ...tablet, wifi_only: false }, [], { wifiOnly: true })
  ).toBeUndefined();
});

it.each([
  null,
  'serialized_then_unlimited',
  'continue',
] as const)('keeps the purchase cap out of unbounded offers for %s', async (effective_policy) => {
  const { merchantOffer } = await import('./merchant-offer');
  const variant = {
    ...variants[1],
    effective_policy,
    available_units: 0,
    stock_quantity: 0,
  };
  expect(merchantOffer(phone, [variant], {})).toMatchObject({
    price: 200000,
    manage_stock: false,
    stock: null,
  });
});

it.each([
  5, 0,
])('keeps parent inventory of %d for tracked SKUs without publishing an unmanaged count', async (units) => {
  const { createChatProductResult } = await import('@/ai/chat-product-result');
  const { merchantOffer } = await import('./merchant-offer');
  const parent = createChatProductResult({
    ...phone,
    images: [],
    stock: units,
    stock_quantity: units,
    manage_stock: false,
  });
  const tracked = {
    ...variants[1],
    stock_quantity: null,
    effective_policy: 'standard',
  };
  expect(parent.stock).toBeNull();
  expect(JSON.parse(JSON.stringify(parent))).toEqual({
    ...parent,
    stock: null,
  });
  const eligible = selectFastCatalogProducts([parent], [tracked], {
    isPhoneCategory: true,
    wifiOnly: false,
  });
  expect(eligible).toHaveLength(units ? 1 : 0);
  const offer = merchantOffer(parent, [tracked], {});
  if (units) expect(offer).toMatchObject({ stock: units, manage_stock: true });
  else expect(offer).toBeUndefined();
  expect(
    merchantOffer(parent, [{ ...tracked, stock_quantity: 0 }], {})
  ).toBeUndefined();
});

it('retains a displayed SKU connectivity until the shopper changes it', async () => {
  const { merchantOffer } = await import('./merchant-offer');
  const { shoppingBrief } = await import(
    '@/lib/ekaette-shopping/shopping-evidence'
  );
  const read = (text: string, variantId?: string) =>
    merchantOffer(phone, variants, {
      variantId,
      wifiOnly: shoppingBrief(text, 'NGN').wifiOnly,
    });
  expect(read('Is it available?', 'wifi')?.price).toBe(100000);
  expect(read('Is it available in Wi-Fi only?', 'cellular')?.price).toBe(
    100000
  );
  expect(read('Is it available? Not Wi-Fi only.', 'wifi')?.price).toBe(200000);
  expect(read('Is it available?', 'cellular')?.price).toBe(200000);
  expect(read('Is it available?')?.price).toBe(200000);
  expect(read('Is it available? Not Wi-Fi only.', 'wifi')?.price).not.toBe(
    100000
  );
  expect(read('Is it available? Wi-Fi only.')?.price).toBe(100000);
});

it('applies the requested connectivity to verified options instead of the title', async () => {
  const { merchantConstraint } = await import('./merchant-constraint');
  const { merchantOffer } = await import('./merchant-offer');
  const { shoppingBrief } = await import(
    '@/lib/ekaette-shopping/shopping-evidence'
  );
  const tablet = { ...phone, name: 'iPad', category: 'Tablets' };
  for (const [query, price] of [
    ['iPad Wi-Fi only', 100000],
    ['iPad not Wi-Fi only', 200000],
  ] as const) {
    const { wifiOnly } = shoppingBrief(query, 'NGN');
    const identify = merchantConstraint(query);
    expect(
      merchantOffer(tablet, variants, {
        wifiOnly,
        matchesAttributes: (attrs) => identify(tablet, attrs),
      })?.price
    ).toBe(price);
  }
});

it('keeps the model identity of explicitly qualified Wi-Fi-only devices', async () => {
  const { merchantOffer } = await import('./merchant-offer');
  const named = {
    ...phone,
    name: 'iPhone 16 Wi-Fi Only',
    has_variants: false,
    variant_model: 'legacy',
  };
  const models = ['iphone 16'];
  expect(merchantOffer(named, [], { models, wifiOnly: true })).toBe(named);
  expect(merchantOffer(named, [], { models })).toBeUndefined();
  expect(
    merchantOffer({ ...named, name: 'iPhone 16 Wi-Fi Only Case' }, [], {
      models,
      wifiOnly: true,
    })
  ).toBeUndefined();
});
it('never quotes a parent with several conditions and no purchasable SKU', () => {
  const parent = {
    ...phone,
    has_variants: false,
    variant_model: null,
    has_condition_offers: false,
    available_conditions: ['new', 'used'],
  };
  expect(
    selectFastCatalogProducts([parent], [], {
      isPhoneCategory: true,
      wifiOnly: false,
    })
  ).toEqual([]);
});
