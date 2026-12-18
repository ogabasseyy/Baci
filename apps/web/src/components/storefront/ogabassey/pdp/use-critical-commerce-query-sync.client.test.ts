import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createCriticalCartProduct } from './critical-cart-product';
import { useCriticalCommerceQuerySync } from './use-critical-commerce-query-sync.client';

const variantProduct = createCriticalCartProduct({
  id: 'prod-1',
  brand: 'Samsung',
  description: 'Galaxy S24 Ultra',
  gtin: '',
  name: 'Galaxy S24 Ultra',
  slug: 'galaxy-s24-ultra',
  price: 900_000,
  status: 'active',
  manage_stock: true,
  mpn: 's24-ultra',
  stock: 10,
  stock_quantity: 10,
  has_variants: true,
  image: '/s24.avif',
  imageHint: 'Galaxy S24 Ultra',
  imageLarge: '/s24.avif',
  variants: [
    {
      id: 'var-256-new',
      product_id: 'prod-1',
      merchant_id: 'merchant-1',
      attributes: { storage: '256GB' },
      condition: 'new',
      price_override: 750_000,
      stock_quantity: 4,
    },
    {
      id: 'var-512-used',
      product_id: 'prod-1',
      merchant_id: 'merchant-1',
      attributes: { storage: '512GB' },
      condition: 'used',
      price_override: 900_000,
      stock_quantity: 3,
    },
  ],
});

function createHookOptions() {
  return {
    initialOfferId: null,
    initialVariantSelection: {
      attributes: { storage: '256GB' },
      condition: 'new',
      variantId: 'var-256-new',
    },
    renderableVariantAxes: ['storage'],
    requiredVariantAxes: ['storage'],
    routeOfferMissing: false,
    selectionCartProduct: variantProduct,
    variantAxisOptions: { storage: ['256GB', '512GB'] },
    variants: variantProduct.variants ?? [],
  };
}

describe('useCriticalCommerceQuerySync', () => {
  it('reuses the default SKU on hydration and refreshes it for a new product', () => {
    const options = { ...createHookOptions(), awaitingQuerySelectionSync: false };
    const { result, rerender } = renderHook(useCriticalCommerceQuerySync, {
      initialProps: options,
    });
    const initial = result.current.defaultVariantSelection;
    expect(initial?.variant.id).toBe('var-256-new');
    rerender({ ...options, awaitingQuerySelectionSync: true });
    expect(result.current.defaultVariantSelection).toBe(initial);
    const variants = options.variants.slice(1);
    rerender({
      ...options,
      variants,
      selectionCartProduct: { ...variantProduct, variants },
    });
    expect(result.current.defaultVariantSelection).not.toBe(initial);
  });

  it('protects shopper interaction against duplicate initial sync and allows fresh query navigation overrides', () => {
    const { result } = renderHook(() =>
      useCriticalCommerceQuerySync(createHookOptions())
    );

    expect(result.current.selectedAttributes.storage).toBe('256GB');

    act(() => {
      result.current.handleQuerySelectionSync({
        initialOfferId: 'offer-used',
        initialVariantSelection: {
          attributes: { storage: '512GB' },
          condition: 'used',
          variantId: 'var-512-used',
        },
        routeOfferMissing: false,
      });
    });

    expect(result.current.selectedAttributes.storage).toBe('512GB');
    expect(result.current.effectiveOfferId).toBe('offer-used');

    act(() => {
      result.current.applyUserAttributeSelection({ storage: '256GB' }, [
        'storage',
      ]);
    });
    expect(result.current.selectedAttributes.storage).toBe('256GB');

    // Replaying the same query key does not overwrite the shopper's click.
    act(() => {
      result.current.handleQuerySelectionSync({
        initialOfferId: 'offer-used',
        initialVariantSelection: {
          attributes: { storage: '512GB' },
          condition: 'used',
          variantId: 'var-512-used',
        },
        routeOfferMissing: false,
      });
    });
    expect(result.current.selectedAttributes.storage).toBe('256GB');

    // A genuinely new query navigation resets the interaction lock and applies.
    act(() => {
      result.current.handleQuerySelectionSync({
        initialOfferId: null,
        initialVariantSelection: {
          attributes: { storage: '512GB' },
          condition: 'used',
          variantId: 'var-512-used',
        },
        routeOfferMissing: true,
      });
    });
    expect(result.current.selectedAttributes.storage).toBe('512GB');
    expect(result.current.effectiveRouteOfferMissing).toBe(true);
  });

  it('ignores canonicalReset before any synced query and restores canonical state afterward', () => {
    const { result } = renderHook(() =>
      useCriticalCommerceQuerySync(createHookOptions())
    );

    act(() => {
      result.current.applyUserAttributeSelection({ storage: '512GB' }, [
        'storage',
      ]);
    });
    expect(result.current.selectedAttributes.storage).toBe('512GB');

    // No prior query sync occurred, so canonicalReset leaves user state intact.
    act(() => {
      result.current.handleQuerySelectionSync({
        canonicalReset: true,
        initialVariantSelection: {
          attributes: { storage: '256GB' },
          condition: 'new',
          variantId: 'var-256-new',
        },
      });
    });
    expect(result.current.selectedAttributes.storage).toBe('512GB');

    act(() => {
      result.current.handleQuerySelectionSync({
        initialOfferId: 'offer-used',
        initialVariantSelection: {
          attributes: { storage: '512GB' },
          condition: 'used',
          variantId: 'var-512-used',
        },
      });
    });
    expect(result.current.effectiveOfferId).toBe('offer-used');

    act(() => {
      result.current.handleQuerySelectionSync({
        canonicalReset: true,
        initialVariantSelection: {
          attributes: { storage: '256GB' },
          condition: 'new',
          variantId: 'var-256-new',
        },
      });
    });
    expect(result.current.effectiveOfferId).toBeNull();
    expect(result.current.selectedAttributes.storage).toBe('256GB');
  });

  it('keeps isQuerySelectionPending true until canonicalReset or query sync resolves', () => {
    const { result } = renderHook(() =>
      useCriticalCommerceQuerySync({
        ...createHookOptions(),
        awaitingQuerySelectionSync: true,
      })
    );

    expect(result.current.isQuerySelectionPending).toBe(true);

    act(() => {
      result.current.applyUserAttributeSelection({ storage: '512GB' }, [
        'storage',
      ]);
    });
    expect(result.current.isQuerySelectionPending).toBe(true);

    act(() => {
      result.current.handleQuerySelectionSync({
        canonicalReset: true,
        initialVariantSelection: {
          attributes: { storage: '256GB' },
          condition: 'new',
          variantId: 'var-256-new',
        },
      });
    });

    expect(result.current.isQuerySelectionPending).toBe(false);
    expect(result.current.selectedAttributes.storage).toBe('512GB');
  });

  it('applies resolved routeOfferMissing while preserving early shopper attribute clicks', () => {
    const { result } = renderHook(() =>
      useCriticalCommerceQuerySync({
        ...createHookOptions(),
        awaitingQuerySelectionSync: true,
      })
    );

    act(() => {
      result.current.applyUserAttributeSelection({ storage: '512GB' }, [
        'storage',
      ]);
    });
    expect(result.current.selectedAttributes.storage).toBe('512GB');

    act(() => {
      result.current.handleQuerySelectionSync({
        initialOfferId: null,
        initialVariantSelection: {
          attributes: { storage: '256GB' },
          condition: 'new',
          variantId: 'var-256-new',
        },
        routeOfferMissing: true,
      });
    });

    expect(result.current.isQuerySelectionPending).toBe(false);
    expect(result.current.selectedAttributes.storage).toBe('512GB');
    expect(result.current.effectiveRouteOfferMissing).toBe(true);
  });

  it('re-arms isQuerySelectionPending when a subsequent navigation signals pending until the next sync commits', () => {
    const { result } = renderHook(() =>
      useCriticalCommerceQuerySync({
        ...createHookOptions(),
        awaitingQuerySelectionSync: true,
      })
    );

    act(() => {
      result.current.handleQuerySelectionSync({
        initialOfferId: 'offer-used',
        initialVariantSelection: {
          attributes: { storage: '512GB' },
          condition: 'used',
          variantId: 'var-512-used',
        },
        routeOfferMissing: false,
      });
    });

    expect(result.current.isQuerySelectionPending).toBe(false);
    expect(result.current.effectiveOfferId).toBe('offer-used');

    act(() => {
      result.current.handleQuerySelectionSync({ pending: true });
    });

    expect(result.current.isQuerySelectionPending).toBe(true);

    act(() => {
      result.current.handleQuerySelectionSync({
        initialOfferId: null,
        routeOfferMissing: true,
      });
    });

    expect(result.current.isQuerySelectionPending).toBe(false);
    expect(result.current.effectiveRouteOfferMissing).toBe(true);
  });
});
