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
    stock: chosen.stock,
    manage_stock: chosen.managed,
  };
}
