import {
  resolveCatalogProductAvailability,
  resolveOfferAllocatableStock,
} from '@baci/shared/lib';
import { getEffectiveStock } from '../src/lib/product-stock';
import { getMcpProductStockSummary } from './product-stock-summary';

interface ParentStock {
  manage_stock?: boolean | null;
  stock?: number | null;
  stock_quantity?: number | null;
}

interface ProductStockSource extends Record<string, unknown> {
  available_units?: number | null;
  effective_policy?: string | null;
  inventory_tracking_policy?: string | null;
  manage_stock?: boolean | null;
  stock?: number | null;
  stock_quantity?: number | null;
}

export function getStructuredDiscoveryStockSummary(input: {
  product: ProductStockSource;
  parentStock: ParentStock;
  kind: 'base' | 'variant' | 'offer';
  pairedVariant?: Record<string, unknown>;
  selectedPolicy?: unknown;
  selectedStockQuantity?: unknown;
}) {
  const {
    product,
    parentStock,
    kind,
    pairedVariant,
    selectedPolicy,
    selectedStockQuantity,
  } = input;
  const pairedOffer = kind === 'offer' && pairedVariant !== undefined;
  const bareOffer = kind === 'offer' && !pairedOffer;
  const normalizedSelectedPolicy =
    typeof selectedPolicy === 'string' && selectedPolicy.trim().length > 0
      ? selectedPolicy.trim()
      : undefined;
  const childStock = (rawQuantity: unknown) => {
    const quantity = Number(
      rawQuantity == null ? getEffectiveStock(parentStock) : rawQuantity
    );
    return Number.isFinite(quantity) && quantity >= 0 ? quantity : null;
  };
  const explicitStock = (rawQuantity: unknown) => {
    const quantity = Number(rawQuantity ?? 0);
    return Number.isFinite(quantity) && quantity >= 0 ? quantity : null;
  };
  const stockQuantity =
    kind === 'base'
      ? explicitStock(product.stock_quantity)
      : pairedOffer
        ? (childStock(pairedVariant.stock_quantity) ?? 0)
        : 0;

  const resolveBareOfferSummaryQuantity = (): number | null => {
    if (selectedStockQuantity === null || selectedStockQuantity === undefined) {
      const baseAvailability = resolveCatalogProductAvailability({
        ...product,
        manage_stock: parentStock.manage_stock,
        stock: parentStock.stock,
        stock_quantity: parentStock.stock_quantity,
      });
      if (baseAvailability.sellWhenOutOfStock) {
        return Number.MAX_SAFE_INTEGER;
      }
      return baseAvailability.isPurchasable
        ? Math.max(
            0,
            baseAvailability.publicQuantity ?? baseAvailability.onHandQuantity
          )
        : 0;
    }

    const explicitOfferUnits = explicitStock(selectedStockQuantity);
    const parentScalarStock = getEffectiveStock(parentStock);
    const parentAvailableUnits =
      typeof product.available_units === 'number' &&
      Number.isFinite(product.available_units)
        ? Math.max(0, Math.trunc(product.available_units))
        : parentScalarStock;
    const allocatable = resolveOfferAllocatableStock(explicitOfferUnits, {
      effective_policy:
        typeof product.effective_policy === 'string'
          ? product.effective_policy
          : undefined,
      inventory_tracking_policy:
        typeof product.inventory_tracking_policy === 'string'
          ? product.inventory_tracking_policy
          : undefined,
      availableUnits: parentAvailableUnits,
      parentStock: parentScalarStock,
    });
    return allocatable ?? 0;
  };

  return getMcpProductStockSummary(
    {
      ...product,
      ...(pairedOffer
        ? {
            stock: undefined,
            available_units:
              typeof pairedVariant.available_units === 'number'
                ? pairedVariant.available_units
                : undefined,
            ...(normalizedSelectedPolicy
              ? {
                  effective_policy: normalizedSelectedPolicy,
                  inventory_tracking_policy: normalizedSelectedPolicy,
                }
              : {}),
          }
        : {}),
      ...(bareOffer
        ? {
            stock: 0,
            stock_quantity: 0,
            available_units: 0,
            manage_stock: true,
            effective_policy: 'off',
            inventory_tracking_policy: 'off',
          }
        : {
            manage_stock:
              normalizedSelectedPolicy === 'serialized_strict'
                ? true
                : parentStock.manage_stock,
            stock_quantity: stockQuantity,
          }),
      has_variants: kind === 'variant',
      has_condition_offers: bareOffer,
    },
    kind === 'variant'
      ? [
          {
            stock_quantity: childStock(selectedStockQuantity),
            ...(normalizedSelectedPolicy
              ? {
                  effective_policy: normalizedSelectedPolicy,
                  inventory_tracking_policy: normalizedSelectedPolicy,
                }
              : {}),
          },
        ]
      : undefined,
    bareOffer ? [{ stock_quantity: resolveBareOfferSummaryQuantity() }] : undefined
  );
}
