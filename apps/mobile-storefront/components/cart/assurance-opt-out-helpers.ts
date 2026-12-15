import { selectProtectiveAccessories } from '@baci/shared/insurance';

export { selectProtectiveAccessories };

export interface StorefrontAccessoryProduct {
  id: string;
  slug?: string;
  name: string;
  brand?: string;
  category?: string;
  category_slug?: string;
  description?: string;
  price: number;
  manage_stock?: boolean;
  stock?: number;
  has_variants?: boolean;
  image?: string;
  imageLarge?: string;
}

export function toAccessoryCartItem(product: StorefrontAccessoryProduct) {
  return {
    product_id: product.id,
    slug: product.slug || product.id,
    name: product.name,
    brand: product.brand,
    category: product.category,
    category_slug: product.category_slug,
    price: Number(product.price),
    quantity: 1,
    image_url: product.image || product.imageLarge,
  };
}
