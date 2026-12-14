import {
  resolveCatalogProductAvailability,
  resolveCatalogVariantAvailability,
} from '@baci/shared/lib';

interface ProductStockSource {
  status?: string | null;
  has_condition_offers?: boolean | null;
  has_variants?: boolean | null;
  inventory_tracking_policy?: string | null;
  effective_policy?: string | null;
  available_units?: number | null;
  manage_stock?: boolean | null;
  stock_quantity?: number | null;
}

interface VariantStockSource {
  stock_quantity?: number | null;
  effective_policy?: string | null;
  inventory_tracking_policy?: string | null;
  available_units?: number | null;
  is_purchasable?: boolean | null;
}

export function getMcpProductStockSummary(
  source: ProductStockSource,
  variants?: readonly VariantStockSource[],
  offers?: readonly VariantStockSource[]
): {
  confidence: 'high' | 'low' | 'none' | 'unconfirmed';
  inStock: boolean | null;
  level: string;
} {
  const baseAvailability = resolveCatalogProductAvailability(source);

  if (baseAvailability.mode === 'inactive') {
    return {
      confidence: 'none',
      inStock: false,
      level: 'Out of Stock',
    };
  }

  const resolvedVariants = (variants ?? []).map((variant) =>
    resolveCatalogVariantAvailability(source, variant, {
      missingVariantStockPolicy: 'zero',
    })
  );
  const resolvedOffers = (offers ?? []).map((offer) => {
    if (offer.stock_quantity === Number.MAX_SAFE_INTEGER) {
      return {
        isPurchasable: true,
        sellWhenOutOfStock: true,
        publicQuantity: null,
        onHandQuantity: 0,
      };
    }
    const finiteUnits =
      typeof offer.stock_quantity === 'number' &&
      Number.isFinite(offer.stock_quantity) &&
      offer.stock_quantity > 0
        ? Math.trunc(offer.stock_quantity)
        : 0;
    return {
      isPurchasable: finiteUnits > 0,
      sellWhenOutOfStock: false,
      publicQuantity: finiteUnits,
      onHandQuantity: finiteUnits,
    };
  });
  const optionLookupFailed =
    (source.has_variants === true && variants === undefined) ||
    (source.has_condition_offers === true && offers === undefined);

  if (baseAvailability.sellWhenOutOfStock) {
    const hasConfirmedOption = [...resolvedVariants, ...resolvedOffers].some(
      (resolved) => resolved.isPurchasable
    );
    if (!hasConfirmedOption) {
      if (optionLookupFailed) {
        return {
          confidence: 'unconfirmed',
          inStock: null,
          level: 'Temporarily unverified',
        };
      }
      if (source.has_variants === true) {
        return {
          confidence: 'none',
          inStock: false,
          level: 'Out of Stock',
        };
      }
    }
    return {
      confidence: 'high',
      inStock: true,
      level: 'In Stock',
    };
  }

  if (
    [...resolvedVariants, ...resolvedOffers].some(
      (resolved) => resolved.isPurchasable && resolved.sellWhenOutOfStock
    )
  ) {
    return {
      confidence: 'high',
      inStock: true,
      level: 'In Stock',
    };
  }

  const knownStock =
    source.has_variants === true
      ? resolvedVariants.reduce(
          (total, resolved) =>
            total +
            (resolved.isPurchasable
              ? Math.max(0, resolved.publicQuantity ?? resolved.onHandQuantity)
              : 0),
          0
        )
      : baseAvailability.isPurchasable
        ? Math.max(
            0,
            baseAvailability.publicQuantity ?? baseAvailability.onHandQuantity
          )
        : 0;
  const offerStock = resolvedOffers.reduce(
    (total, resolved) =>
      total +
      (resolved.isPurchasable
        ? Math.max(0, resolved.publicQuantity ?? resolved.onHandQuantity)
        : 0),
    0
  );
  // The parent quantity may already include offer inventory; avoid double counting.
  const stockQuantity = Math.max(knownStock, offerStock);

  if (stockQuantity === 0 && optionLookupFailed) {
    return {
      confidence: 'unconfirmed',
      inStock: null,
      level: 'Temporarily unverified',
    };
  }

  if (
    stockQuantity === 0 &&
    source.has_variants === true &&
    resolvedVariants.some((resolved) => resolved.isPurchasable)
  ) {
    return {
      confidence: 'low',
      inStock: true,
      level: 'In Stock',
    };
  }

  if (stockQuantity > 10) {
    return {
      confidence: 'high',
      inStock: true,
      level: 'High Stock',
    };
  }

  if (stockQuantity > 5) {
    return {
      confidence: 'low',
      inStock: true,
      level: 'Low Stock',
    };
  }

  if (stockQuantity > 0) {
    return {
      confidence: 'low',
      inStock: true,
      level: 'Last Units',
    };
  }

  return {
    confidence: 'none',
    inStock: false,
    level: 'Out of Stock',
  };
}
