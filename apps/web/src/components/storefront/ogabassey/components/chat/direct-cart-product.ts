import type { Product } from '@/lib/products';
import type { StorefrontAgentUiProduct } from '@/schemas/storefront-agent-ui-contract';
import type { DirectOption } from './read-direct-options';

export function directCartProduct(
  product: Pick<
    StorefrontAgentUiProduct,
    'id' | 'name' | 'brand' | 'category' | 'description'
  >,
  slug: string,
  chosen: DirectOption
): Product {
  // A positive purchase flag without a count authorizes one unit only.
  // This is an add limit for tracked cart lines, never a stock claim.
  const verifiedAddLimit = chosen.stock ?? (chosen.managed && chosen.availability === 'in_stock' ? 1 : 0);
  const photo = chosen.image ?? '/placeholder.svg';
  return {
    id: product.id,
    slug,
    name: product.name,
    brand: product.brand ?? '',
    category: product.category ?? undefined,
    gtin: '',
    mpn: slug,
    description: product.description ?? '',
    image: photo,
    imageLarge: photo,
    imageHint: product.name,
    images: [{ url: photo, alt: product.name, order: 0 }],
    has_variants: true,
    status: 'active',
    price: chosen.price,
    stock: verifiedAddLimit,
    manage_stock: chosen.managed,
  };
}
