import type { QuoteComparableOrderItem } from './international-quote-items-match';
import { readPackageDimensionsCm } from './package-dimensions';
import { productWeightToKg } from './product-weight-to-kg';
import { survivingShipmentQuantity } from './surviving-shipment-quantity';

export function quotedShipmentItemWeight(item: {
  product?: {
    weight_value?: number | string | null;
    weight_unit?: string | null;
  } | null;
  products?:
    | {
        weight_value?: number | string | null;
        weight_unit?: string | null;
      }
    | Array<{
        weight_value?: number | string | null;
        weight_unit?: string | null;
      }>
    | null;
}): number | undefined {
  const related = item.product ?? item.products;
  const product = Array.isArray(related) ? related[0] : related;
  return (
    productWeightToKg(product?.weight_value, product?.weight_unit) ?? undefined
  );
}

/**
 * Convert raw order item records (including joined catalog product metadata)
 * into normalized comparable items for quote-vs-order matching.
 */
export function toQuoteComparableOrderItems(
  items: unknown,
  options: { defaultWeight?: number; quantityMode?: 'original' } = {}
): QuoteComparableOrderItem[] {
  if (!Array.isArray(items)) return [];
  return items.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const record = item as {
      name?: string | null;
      quantity?: number | null;
      price?: number | string | null;
      fulfillment_data?: unknown;
      length?: number | string | null;
      width?: number | string | null;
      height?: number | string | null;
      product?: Parameters<typeof quotedShipmentItemWeight>[0]['product'] & {
        dimensions?: unknown;
        name?: string | null;
      };
      products?: Parameters<typeof quotedShipmentItemWeight>[0]['products'] & {
        dimensions?: unknown;
        name?: string | null;
      };
    };
    const related = record.product ?? record.products;
    const product = Array.isArray(related) ? related[0] : related;
    const catalogName =
      product &&
      typeof product === 'object' &&
      'name' in product &&
      typeof product.name === 'string'
        ? product.name
        : null;
    const dimensions =
      readPackageDimensionsCm(
        product && typeof product === 'object' && 'dimensions' in product
          ? product.dimensions
          : undefined
      ) ??
      readPackageDimensionsCm({
        length: record.length,
        width: record.width,
        height: record.height,
      });
    const quantity =
      options.quantityMode === 'original'
        ? Math.max(0, record.quantity ?? 1)
        : survivingShipmentQuantity({
            fulfillment_data: record.fulfillment_data,
            quantity: record.quantity ?? null,
          });
    if (quantity <= 0) return [];
    return [
      {
        name: record.name ?? null,
        ...(catalogName ? { catalogName } : {}),
        quantity,
        price: record.price,
        weight: quotedShipmentItemWeight(record) ?? options.defaultWeight,
        ...(dimensions ?? {}),
      },
    ];
  });
}
