import {
  getEffectiveProductStock,
  getImagePayloadUrl,
  type ProductSelectionRequiredInput,
} from '@baci/shared/lib';
import { isWifiOnlyConnectivity } from '@/app/api/chat/fast-catalog-wifi';
import { isProductStockManaged } from '@/lib/chatwoot/product-card-is-stock-managed';

interface ChatProductRow extends ProductSelectionRequiredInput {
  product_key_specs?: unknown;
  condition?: string | null;
  minimum_order_quantity?: number | null;
  brand: string | null;
  category: string | null;
  description: string | null;
  has_variants?: boolean | null;
  id: string;
  images: unknown;
  manage_stock?: boolean | null;
  name: string;
  price: number;
  slug?: string | null;
  status: string | null;
  stock: number | null;
  stock_quantity?: number | null;
}

export interface ChatProductResult extends ProductSelectionRequiredInput {
  /** Verified SKU underlying the quoted price, rechecked on every turn. */
  variant_id?: string;
  wifi_only?: boolean;
  condition?: string | null;
  minimum_order_quantity?: number | null;
  brand: string | null;
  category: string | null;
  description: string | null;
  has_variants?: boolean;
  id: string;
  image_url: string | null;
  manage_stock?: boolean;
  name: string;
  price: number;
  slug?: string | null;
  status: string | null;
  stock: number | null;
}

function getFirstImageUrl(images: unknown): string | null {
  if (!Array.isArray(images)) return null;

  for (const image of images) {
    const url = getImagePayloadUrl(image);
    if (url) return url;
  }
  return null;
}

// A child SKU can track inventory independently of its parent. Keep the
// parent's effective fallback with this in-process row only. Cards and
// serialized model inputs must never publish an unmanaged quantity.
const parentQuantities = new WeakMap<ChatProductResult, number>();
export function variantParentQuantity(product: ChatProductResult) {
  return parentQuantities.get(product) ?? product.stock ?? 0;
}

/** Maps the exact public fields a chat card may receive from catalog tools. */
export function createChatProductResult(
  product: ChatProductRow
): ChatProductResult {
  const specs = Array.isArray(product.product_key_specs)
    ? product.product_key_specs[0]
    : product.product_key_specs;
  const wifiOnly =
    specs &&
    typeof specs === 'object' &&
    isWifiOnlyConnectivity(specs as Record<string, unknown>);
  const quantity = getEffectiveProductStock(product);
  const unmanaged = !isProductStockManaged(product);
  const result: ChatProductResult = {
    ...(wifiOnly ? { wifi_only: true } : {}),
    ...(product.condition !== undefined
      ? { condition: product.condition }
      : {}),
    ...(product.minimum_order_quantity !== undefined
      ? { minimum_order_quantity: product.minimum_order_quantity }
      : {}),
    brand: product.brand,
    category: product.category,
    description: product.description,
    ...(product.available_conditions !== undefined
      ? { available_conditions: product.available_conditions }
      : {}),
    ...(product.has_condition_offers !== undefined
      ? { has_condition_offers: product.has_condition_offers }
      : {}),
    ...(product.variant_model !== undefined
      ? { variant_model: product.variant_model }
      : {}),
    ...(product.has_variants !== undefined
      ? { has_variants: product.has_variants === true }
      : {}),
    id: product.id,
    image_url: getFirstImageUrl(product.images),
    ...(product.manage_stock !== undefined ? { manage_stock: !unmanaged } : {}),
    name: product.name,
    price: product.price,
    ...(product.slug !== undefined ? { slug: product.slug } : {}),
    status: product.status,
    // Unbounded stock has no public unit count. Never serialize a cart cap.
    stock: unmanaged ? null : quantity,
  };
  if (
    unmanaged &&
    (product.has_variants || product.variant_model === 'sku_matrix')
  )
    parentQuantities.set(result, quantity);
  return result;
}
