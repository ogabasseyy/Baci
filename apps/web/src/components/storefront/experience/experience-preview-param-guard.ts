import type { PublicProduct } from '@baci/shared/experience';

const SAFE_SEG = /^[a-zA-Z0-9_-]+$/;
const CAT_SLUG_KEYS = new Set([
  'category',
  'categorySlug',
  'collection',
  'collectionSlug',
  'department',
]);
const NON_SLUG_PRODUCT_QUALIFIERS = new Set([
  'category',
  'categorySlug',
  'collection',
  'collectionSlug',
  'department',
  'categoryId',
  'collectionId',
  'productId',
  'sku',
  'brand',
  'condition',
  'variant',
  'variantId',
  'filter',
  'page',
]);

function readSafeStr(obj: unknown, key: string): string | undefined {
  if (!obj || typeof obj !== 'object' || !(key in obj)) return undefined;
  const val = (obj as Record<string, unknown>)[key];
  return typeof val === 'string' && SAFE_SEG.test(val) ? val : undefined;
}

export function areMatchedProductParamsCompatible(
  params: Record<string, string>,
  candidate: PublicProduct
): boolean {
  const reqVariant = params.variantId ?? params.variant;
  for (const [key, val] of Object.entries(params)) {
    if (!val || !SAFE_SEG.test(val)) return false;
    if (key === 'productId') {
      if (candidate.id !== val) return false;
      continue;
    }
    if (key === 'sku') {
      const prodSku = readSafeStr(candidate, 'sku');
      const matchesProdSku = !reqVariant && prodSku === val;
      const matchesVarSku = candidate.variants.some((v) => {
        if (reqVariant && v.id !== reqVariant) return false;
        const vSku = readSafeStr(v, 'sku');
        return vSku === val || (!vSku && prodSku === val);
      });
      if (!matchesProdSku && !matchesVarSku) return false;
      continue;
    }
    if (key === 'variant' || key === 'variantId') {
      if (!candidate.variants.some((v) => v.id === val)) return false;
      continue;
    }
    if (key === 'categoryId' || key === 'collectionId') {
      const candCatId =
        readSafeStr(candidate, 'categoryId') ??
        readSafeStr(candidate, 'collectionId');
      if (!candCatId || candCatId.toLowerCase() !== val.toLowerCase()) {
        return false;
      }
      continue;
    }
    if (key === 'brand' || key === 'condition') {
      const candField = readSafeStr(candidate, key);
      if (!candField || candField.toLowerCase() !== val.toLowerCase()) {
        return false;
      }
      continue;
    }
    if (CAT_SLUG_KEYS.has(key)) {
      const candCatSlug =
        readSafeStr(candidate, 'categorySlug') ??
        readSafeStr(candidate, 'category') ??
        readSafeStr(candidate, 'collectionSlug');
      if (candCatSlug && candCatSlug.toLowerCase() !== val.toLowerCase()) {
        return false;
      }
      continue;
    }
    if (key === 'page' || key === 'filter') continue;
    if (!NON_SLUG_PRODUCT_QUALIFIERS.has(key) && candidate.slug !== val) {
      return false;
    }
  }
  return true;
}
