import {
  cloneElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from 'react';

export const baseMerchant = {
  id: 'merchant-1',
  business_name: 'TestStore',
  slug: 'teststore',
  logo_url: null,
  payout_currency: 'NGN',
  country: 'NG',
  is_published: true,
};

export const categorizedDetailedProduct = {
  id: 'prod-1',
  merchant_id: 'merchant-1',
  name: 'HP Laptop 14-ep0063nia',
  slug: 'hp-laptop-14-ep0063nia',
  description: 'A laptop',
  status: 'active',
  price: 645600,
  compare_at_price: null,
  manage_stock: false,
  stock: 10,
  stock_quantity: 10,
  images: [] as string[],
  imageHint: null,
  brand: 'HP',
  gtin: null,
  mpn: null,
  category: 'Laptops',
  categories: {
    id: 'cat-1',
    name: 'Laptops',
    slug: 'laptops',
    parent_id: null,
  },
  product_variants: [] as Record<string, unknown>[],
  product_offers: [] as Record<string, unknown>[],
  condition: 'new',
  fulfillmentFields: [],
  updated_at: '2026-06-13T10:00:00.000Z',
};

export function toLegacyCachedProduct(
  product: Record<string, unknown> = categorizedDetailedProduct
) {
  return {
    ...product,
    canonical_url: null,
    has_variants: Boolean(product.has_variants),
    base_price: product.price,
    quantity: product.stock_quantity ?? product.stock,
    offers: product.product_offers,
    product_categories: [{ categories: product.categories }],
  };
}

type RscOptions = { pruneSkippedContent?: boolean; skipContent?: boolean };
type RscProps = Record<string, unknown> & { children?: ReactNode };

export async function resolvePdpRsc(
  element: PromiseLike<ReactNode> | ReactNode,
  options: RscOptions = {}
): Promise<ReactNode> {
  if (!element) return element;
  if (Array.isArray(element)) {
    return Promise.all(element.map((item) => resolvePdpRsc(item, options)));
  }
  if (typeof element === 'object' && 'then' in element) {
    return resolvePdpRsc(await (element as PromiseLike<ReactNode>), options);
  }
  if (isValidElement<RscProps>(element)) {
    const { type, props } = element;
    const isDeferred =
      typeof type === 'function' &&
      type.constructor.name === 'AsyncFunction' &&
      ((typeof props.slug === 'string' &&
        typeof props.searchParams === 'object' &&
        props.searchParams !== null &&
        (props.productResultPromise != null ||
          props.commerceProduct != null)) ||
        props.basePathPromise != null);
    if (isDeferred && options.skipContent) {
      return options.pruneSkippedContent ? null : element;
    }
    if (typeof type === 'function') {
      try {
        const fn = type as (p: RscProps) => PromiseLike<ReactNode> | ReactNode;
        return resolvePdpRsc(await fn(props), options);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (
          !msg.includes('NEXT_REDIRECT') &&
          !msg.includes('NEXT_NOT_FOUND') &&
          !msg.includes('Invalid hook call')
        ) {
          throw error;
        }
        return element;
      }
    }
    if ('children' in props) {
      return cloneElement(
        element as ReactElement<RscProps>,
        {},
        await resolvePdpRsc(props.children, options)
      );
    }
  }
  return element;
}
