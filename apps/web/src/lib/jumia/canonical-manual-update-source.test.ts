import { describe, expect, it } from 'vitest';
import { resolveCanonicalManualUpdateSourceValue } from './canonical-manual-update-source';
import type {
  CanonicalProduct,
  CanonicalVariant,
} from './prepare-product-feed-types';

const merchantId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const productId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const variantId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const siblingId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const anchorId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const sourceVersion = 'f'.repeat(64);

const parentListing = {
  merchantId,
  sourceProductId: productId,
  sourceVariantId: null,
  sellerSku: 'CONSOLE',
};
const variantListing = {
  ...parentListing,
  sourceVariantId: variantId,
  sellerSku: 'CONSOLE-RED',
};

const product = {
  id: productId,
  merchantId,
  status: 'active',
  hasVariants: false,
  variantModel: null,
  updatedAt: '2026-12-17T00:00:00Z',
  name: 'Synthetic console',
  description: 'A synthetic fixture',
  sku: 'CONSOLE',
  exportImages: [],
  price: 1200.5,
  stock: 2,
  stockQuantity: 8,
  manageStock: true,
  inventoryTrackingPolicy: 'off',
  inventoryAnchorVariantId: null,
  condition: 'new',
  weightValue: 1,
  weightUnit: 'kg',
  categoryId: null,
  jumia_price: 42,
} satisfies CanonicalProduct & { jumia_price: number };

const variant = {
  id: variantId,
  attributes: { edition: 'red' },
  sku: 'CONSOLE-RED',
  priceOverride: 900.5,
  stockQuantity: 0,
  inventoryTrackingPolicy: 'inherit',
  condition: 'new',
  updatedAt: '2026-12-17T00:01:00Z',
  isInventoryAnchor: false,
  jumia_price: 21,
} satisfies CanonicalVariant & { jumia_price: number };
const sibling = { ...variant, id: siblingId, sku: 'CONSOLE-BLUE' };
const anchor = {
  ...variant,
  id: anchorId,
  priceOverride: 99,
  stockQuantity: 4,
  isInventoryAnchor: true,
};
const variantProduct = { ...product, hasVariants: true };

function current(product: CanonicalProduct, variants: CanonicalVariant[] = []) {
  return {
    sourceVersion,
    source: { contractVersion: 1 as const, product, variants },
  };
}

const simple = {
  original: parentListing,
  expectedSourceVersion: sourceVersion,
  current: current(product),
};
const family = {
  original: variantListing,
  expectedSourceVersion: sourceVersion,
  current: current(variantProduct, [sibling, variant]),
};

function expectUnavailable(
  input: Omit<
    Parameters<typeof resolveCanonicalManualUpdateSourceValue>[0],
    'operation'
  >
) {
  for (const operation of ['price', 'stock'] as const) {
    expect(
      resolveCanonicalManualUpdateSourceValue({ ...input, operation })
    ).toBeNull();
  }
}

describe('canonical Jumia manual update source binding', () => {
  it.each([
    ['price', 1200.5],
    ['stock', 8],
  ] as const)('reads the live parent %s without using a Jumia override', (operation, expected) => {
    expect(
      resolveCanonicalManualUpdateSourceValue({ ...simple, operation })
    ).toBe(expected);
  });

  it.each([
    ['price', 900.5],
    ['stock', 0],
  ] as const)('reads exact original variant %s rather than the parent, sibling or anchor', (operation, expected) => {
    expect(
      resolveCanonicalManualUpdateSourceValue({
        ...family,
        operation,
        current: current(
          { ...variantProduct, inventoryAnchorVariantId: anchorId },
          [sibling, anchor, variant]
        ),
      })
    ).toBe(expected);
  });

  it.each([
    ['price', 1200.5],
    ['stock', 8],
  ] as const)('reads product %s for the R1 anchor-only fallback', (operation, expected) => {
    expect(
      resolveCanonicalManualUpdateSourceValue({
        ...simple,
        operation,
        current: current(
          { ...variantProduct, inventoryAnchorVariantId: anchorId },
          [anchor]
        ),
      })
    ).toBe(expected);
  });

  it('uses the latest prepared price even when the creation version no longer matches', () => {
    const original = { ...parentListing, sourceVersion: '1'.repeat(64) };

    expect(
      resolveCanonicalManualUpdateSourceValue({
        ...simple,
        original,
        operation: 'price',
        current: current({ ...product, price: 1350 }),
      })
    ).toBe(1350);
  });

  it('inherits the canonical product price only for an explicit null variant override', () => {
    expect(
      resolveCanonicalManualUpdateSourceValue({
        ...family,
        operation: 'price',
        current: current(variantProduct, [{ ...variant, priceOverride: null }]),
      })
    ).toBe(1200.5);
  });

  it('ignores inventory policy for price and refuses unmanaged stock independently', () => {
    const input = {
      ...family,
      current: current({ ...variantProduct, manageStock: false }, [variant]),
    };

    expect(
      resolveCanonicalManualUpdateSourceValue({ ...input, operation: 'price' })
    ).toBe(900.5);
    expect(
      resolveCanonicalManualUpdateSourceValue({ ...input, operation: 'stock' })
    ).toBeNull();
  });

  it('does not turn an unavailable variant quantity into parent stock', () => {
    expect(
      resolveCanonicalManualUpdateSourceValue({
        ...family,
        operation: 'stock',
        current: current(variantProduct, [{ ...variant, stockQuantity: null }]),
      })
    ).toBeNull();
  });

  it('does not use valid product or Jumia prices for an invalid variant override', () => {
    expect(
      resolveCanonicalManualUpdateSourceValue({
        ...family,
        operation: 'price',
        current: current(variantProduct, [{ ...variant, priceOverride: 0 }]),
      })
    ).toBeNull();
  });

  it('does not require a usable price for a finite stock update', () => {
    expect(
      resolveCanonicalManualUpdateSourceValue({
        ...family,
        operation: 'stock',
        current: current({ ...variantProduct, price: null }, [
          { ...variant, priceOverride: null },
        ]),
      })
    ).toBe(0);
  });

  it.each([
    ['deleted product', null],
    ['same-SKU replacement product', current({ ...product, id: siblingId })],
    ['wrong merchant', current({ ...product, merchantId: siblingId })],
    ['inactive product', current({ ...product, status: 'draft' })],
    ['changed product SKU', current({ ...product, sku: 'console' })],
    ['unknown variant status', current({ ...product, hasVariants: null })],
    ['required variants missing', current(variantProduct)],
    ['sellable variant added', current(variantProduct, [variant])],
    ['variant flag conflict', current(product, [variant])],
    ['anchor without pointer', current(variantProduct, [anchor])],
    [
      'anchor pointer without row',
      current({ ...product, inventoryAnchorVariantId: anchorId }),
    ],
    [
      'anchor pointer for a different row',
      current({ ...variantProduct, inventoryAnchorVariantId: siblingId }, [
        anchor,
      ]),
    ],
    [
      'two anchor rows',
      current({ ...variantProduct, inventoryAnchorVariantId: anchorId }, [
        anchor,
        { ...anchor, id: siblingId },
      ]),
    ],
    [
      'stale update version',
      { ...simple.current, sourceVersion: '0'.repeat(64) },
    ],
  ])('rejects %s for both operations', (_reason, live) => {
    expectUnavailable({ ...simple, current: live });
  });

  it.each([
    ['original variant deleted', current(variantProduct, [sibling])],
    [
      'same-SKU variant replaced',
      current(variantProduct, [{ ...variant, id: siblingId }]),
    ],
    [
      'live variant SKU changed',
      current(variantProduct, [{ ...variant, sku: 'console-red' }]),
    ],
    [
      'live variant SKU padded',
      current(variantProduct, [{ ...variant, sku: ' CONSOLE-RED' }]),
    ],
    [
      'live variant SKU missing',
      current(variantProduct, [{ ...variant, sku: null }]),
    ],
    [
      'duplicate variant ID',
      current(variantProduct, [variant, { ...sibling, id: variantId }]),
    ],
    [
      'duplicate sellable SKU',
      current(variantProduct, [variant, { ...sibling, sku: variant.sku }]),
    ],
    [
      'original variant converted to an anchor',
      current({ ...variantProduct, inventoryAnchorVariantId: variantId }, [
        { ...variant, isInventoryAnchor: true },
        sibling,
      ]),
    ],
  ])('rejects %s for both operations', (_reason, live) => {
    expectUnavailable({ ...family, current: live });
  });

  it('does not accept equal but missing version evidence', () => {
    expect(
      resolveCanonicalManualUpdateSourceValue({
        ...simple,
        operation: 'price',
        expectedSourceVersion: '',
        current: { ...simple.current, sourceVersion: '' },
      })
    ).toBeNull();
  });
});
