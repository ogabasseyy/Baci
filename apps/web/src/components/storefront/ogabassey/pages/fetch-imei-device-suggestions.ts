import type { ProductSuggestion } from './imei-checker-types';

/** Optional catalogue hints; selected products never alter paid-check identity. */
export async function fetchDeviceSuggestions(
  query: string,
  merchantId: string,
  signal?: AbortSignal
): Promise<ProductSuggestion[] | null> {
  try {
    const response = await fetch(
      `/api/storefront/products?merchant_id=${encodeURIComponent(merchantId)}&q=${encodeURIComponent(query)}&limit=5&compact=true`,
      { signal }
    );
    if (!response.ok) return null;
    const data: unknown = await response.json();
    if (
      !data ||
      typeof data !== 'object' ||
      !('products' in data) ||
      !Array.isArray(data.products)
    )
      return [];
    return data.products.flatMap((product: unknown): ProductSuggestion[] => {
      if (
        !product ||
        typeof product !== 'object' ||
        !('id' in product) ||
        typeof product.id !== 'string' ||
        !('name' in product) ||
        typeof product.name !== 'string'
      )
        return [];
      return [
        {
          id: product.id,
          name: product.name,
          category:
            'category' in product && typeof product.category === 'string'
              ? product.category
              : undefined,
          image:
            'image' in product && typeof product.image === 'string'
              ? product.image
              : undefined,
        },
      ];
    });
  } catch {
    if (!signal?.aborted) console.warn('Failed to fetch device suggestions');
    return null;
  }
}
