import { z } from 'zod';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const workerCatalogUuidSchema = z.string().regex(UUID_RE);

function hasNoControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return false;
  }
  return true;
}

const optionalBoundedParam = z
  .string()
  .max(200)
  .refine(hasNoControlChars)
  .optional()
  .transform((v) => (v && v.trim().length > 0 ? v.trim() : null));

function boundedPageInt(fallback: number, max: number) {
  return z
    .string()
    .max(16)
    .optional()
    .transform((raw) => {
      if (!raw || !/^\d+$/.test(raw)) return fallback;
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isSafeInteger(parsed) || parsed < 1) return fallback;
      return Math.min(parsed, max);
    });
}

export const workerEdgeCatalogSearchQuerySchema = z.object({
  q: optionalBoundedParam,
  category: optionalBoundedParam,
  categoryId: optionalBoundedParam,
  brand: optionalBoundedParam,
  condition: optionalBoundedParam,
  limit: boundedPageInt(24, 48),
  page: boundedPageInt(1, 200),
});

export const workerEdgeCatalogProductQuerySchema = z.object({
  productSlug: optionalBoundedParam,
  productId: optionalBoundedParam,
  sku: optionalBoundedParam,
  variantId: optionalBoundedParam,
  category: optionalBoundedParam,
  categoryId: optionalBoundedParam,
});
