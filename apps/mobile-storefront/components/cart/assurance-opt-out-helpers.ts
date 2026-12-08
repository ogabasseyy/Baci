const PROTECTIVE_ACCESSORY_PATTERN =
  /screen\s*(?:guard|protector)|tempered\s*glass|\b(?:case|pouch|cover|sleeve)\b/i;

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

export function selectProtectiveAccessories(
  products: readonly StorefrontAccessoryProduct[]
): StorefrontAccessoryProduct[] {
  const inStock = products.filter(
    (product) =>
      Number(product.price) > 0 &&
      !product.has_variants &&
      (!product.manage_stock || Number(product.stock ?? 1) > 0)
  );
  const protective = inStock.filter((product) =>
    PROTECTIVE_ACCESSORY_PATTERN.test(
      `${product.name} ${product.category ?? ''} ${product.description ?? ''}`
    )
  );
  const others = inStock.filter((product) => !protective.includes(product));
  return [...protective, ...others].slice(0, 3);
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
