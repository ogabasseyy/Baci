import type { RefinementParams, SearchRefinements } from '@baci/shared/lib';
import { SEARCH_SORT_OPTIONS } from '@baci/shared/lib/search-sort-options';

const UUID_RE =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;
const CONDITIONS = new Set<NonNullable<SearchRefinements['condition']>>([
  'new',
  'open_box',
  'used',
]);
const INVALID_FILTER_ERROR = 'Check your filter values and price range';

function parseOptionalNumber(
  value: unknown,
  max: number
): { ok: true; value: number | undefined } | { ok: false } {
  if (value == null) return { ok: true, value: undefined };
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return { ok: true, value: undefined };
    if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return { ok: false };
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > max) {
      return { ok: false };
    }
    return { ok: true, value: parsed };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0 || value > max) {
      return { ok: false };
    }
    return { ok: true, value };
  }
  return { ok: false };
}

function parseOptionalText(
  value: unknown,
  maxLength: number
): { ok: true; value: string | undefined } | { ok: false } {
  if (!value) return { ok: true, value: undefined };
  if (typeof value !== 'string') return { ok: false };
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > maxLength) return { ok: false };
  return { ok: true, value: trimmed };
}

function parseOptionalUuid(
  value: unknown
): { ok: true; value: string | undefined } | { ok: false } {
  if (!value) return { ok: true, value: undefined };
  if (typeof value !== 'string' || !UUID_RE.test(value)) return { ok: false };
  return { ok: true, value };
}

function parseOptionalCondition(
  value: unknown
):
  | { ok: true; value: SearchRefinements['condition'] | undefined }
  | { ok: false } {
  if (!value) return { ok: true, value: undefined };
  if (
    typeof value !== 'string' ||
    !CONDITIONS.has(value as NonNullable<SearchRefinements['condition']>)
  ) {
    return { ok: false };
  }
  return {
    ok: true,
    value: value as NonNullable<SearchRefinements['condition']>,
  };
}

/**
 * Zod-free client parser matching `parseSearchRefinements` from `@baci/shared/lib`
 * so search filter controls do not ship the Zod runtime in the initial bundle.
 */
export function parseSearchRefinementsClient(
  input: RefinementParams
):
  | { success: true; data: SearchRefinements }
  | { success: false; error: string } {
  if (Array.isArray(input.sort)) {
    return { success: false, error: 'Choose one sort order' };
  }
  const sortOption = SEARCH_SORT_OPTIONS.find(
    (option) => option.value === input.sort
  );
  if (input.sort != null && !sortOption) {
    return { success: false, error: 'Choose a valid sort order' };
  }

  const rawBrands =
    input.brand == null
      ? []
      : Array.isArray(input.brand)
        ? input.brand
        : [input.brand];
  const brands = [...new Set(rawBrands)].sort();
  if (
    brands.length > 50 ||
    brands.some(
      (brand) =>
        typeof brand !== 'string' ||
        brand.length > 160 ||
        brand.trim().length === 0
    )
  ) {
    return { success: false, error: INVALID_FILTER_ERROR };
  }

  const categoryId = parseOptionalUuid(input.category);
  const condition = parseOptionalCondition(input.condition);
  const processor = parseOptionalText(input.processor, 80);
  const minPrice = parseOptionalNumber(input.minPrice, Number.MAX_SAFE_INTEGER);
  const maxPrice = parseOptionalNumber(input.maxPrice, Number.MAX_SAFE_INTEGER);
  const minRating = parseOptionalNumber(input.minRating, 5);

  if (
    !categoryId.ok ||
    !condition.ok ||
    !processor.ok ||
    !minPrice.ok ||
    !maxPrice.ok ||
    !minRating.ok
  ) {
    return { success: false, error: INVALID_FILTER_ERROR };
  }

  if (
    minPrice.value !== undefined &&
    maxPrice.value !== undefined &&
    minPrice.value > maxPrice.value
  ) {
    return { success: false, error: INVALID_FILTER_ERROR };
  }

  return {
    success: true,
    data: {
      processor: processor.value,
      brands,
      sort: sortOption?.value ?? 'relevance',
      categoryId: categoryId.value,
      condition: condition.value,
      minPrice: minPrice.value,
      maxPrice: maxPrice.value,
      minRating: minRating.value,
    },
  };
}
