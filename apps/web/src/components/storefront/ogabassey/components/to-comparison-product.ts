import { resolveStorefrontProductCategoryName } from '@/lib/storefront-product-category-name';
import { isUnsupportedSpecValue } from '@/lib/storefront-specs/is-unsupported-spec-value';
import { buildProductSpecData } from '@/lib/storefront-specs/spec-data';
import { normalizeProductCondition, type Product } from '../types';
import type { SearchResultProduct } from './comparison-search-types';

export function toComparisonProduct(
  rawProduct: SearchResultProduct,
  formatPrice: (price: number) => string,
  merchantId?: string
): Product {
  const heroImage = rawProduct.imageLarge || rawProduct.image || '';
  const categoryName = resolveStorefrontProductCategoryName(rawProduct);
  const specData = buildProductSpecData({
      brand: rawProduct.brand,
      category: rawProduct.category,
      category_slug: rawProduct.category_slug,
      categories: rawProduct.categories,
      condition: rawProduct.condition,
      description: rawProduct.description,
      product_key_specs: rawProduct.product_key_specs,
      specifications: rawProduct.specifications,
      variant_attributes: rawProduct.variant_attributes,
  });
  return {
      id: rawProduct.id,
      merchantId,
      name: rawProduct.name,
      slug: rawProduct.slug,
      price: formatPrice(rawProduct.price),
      rawPrice: rawProduct.price,
      image: heroImage,
      images: [heroImage],
      description: rawProduct.description || '',
      rating: rawProduct.rating || 0,
      category: categoryName ?? rawProduct.category,
      categorySlug:
          [rawProduct.categories?.slug, rawProduct.category_slug]
              .map((value) => value?.trim())
              .find((value) => value && !isUnsupportedSpecValue(value)) ||
          undefined,
      condition: normalizeProductCondition(rawProduct.condition) || 'new',
      brand: rawProduct.brand,
      product_key_specs: rawProduct.product_key_specs,
      variant_attributes: rawProduct.variant_attributes,
      detailedSpecs: specData.detailedSpecs,
      specs: specData.specs,
  };
}
