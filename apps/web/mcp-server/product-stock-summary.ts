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
  manage_stock?: boolean | null;
  stock_quantity?: number | null;
}

interface VariantStockSource {
  stock_quantity?: number | null;
  effective_policy?: string | null;
  inventory_tracking_policy?: string | null;
  available_units?: number | null;
}

export function getMcpProductStockSummary(
  source: ProductStockSource,
  variants?: readonly VariantStockSource[],
  offers?: readonly VariantStockSource[]
): { confidence: 'high' | 'low' | 'none' | 'unconfirmed'; inStock: boolean | null; level: string } {
  const baseAvailability = resolveCatalogProductAvailability(source);

  if (baseAvailability.mode === 'inactive') {
    return {
      confidence: 'none',
      inStock: false,
      level: 'Out of Stock',
    };
  }

  if (baseAvailability.sellWhenOutOfStock) {
    if (source.has_variants === true && variants && variants.length > 0) {
      const hasPurchasableVariant = variants.some(
        (variant) =>
          resolveCatalogVariantAvailability(source, variant, {
            missingVariantStockPolicy: 'zero',
          }).isPurchasable
      );
      if (!hasPurchasableVariant && (!offers || offers.length === 0)) {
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

  const knownStock = source.has_variants === true
    ? (variants ?? []).reduce((total, variant) => total + Math.max(0, Number(variant.stock_quantity ?? 0)), 0)
    : Math.max(0, Number(source.stock_quantity ?? 0));
  const offerStock = (offers ?? []).reduce((total, offer) => total + Math.max(0, Number(offer.stock_quantity ?? 0)), 0);
  // The parent quantity may already include offer inventory; avoid double counting.
  const stockQuantity = Math.max(knownStock, offerStock);

  if (stockQuantity === 0 &&
    ((source.has_variants === true && variants === undefined) ||
      (source.has_condition_offers === true && offers === undefined))) {
    return {
      confidence: 'unconfirmed',
      inStock: null,
      level: 'Temporarily unverified',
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
