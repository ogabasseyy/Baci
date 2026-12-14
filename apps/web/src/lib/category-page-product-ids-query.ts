import {
  applyCategoryGraphicsPredicate,
  buildCategoryGraphicsJoin,
  normalizeCategoryGraphicsValues,
} from '@/lib/category-page-graphics-query';
import type { getPublicSupabaseClient } from '@/lib/public-supabase-client';
import type {
  CachedCategoryPageProductScope,
  CategoryPageProductFilters,
} from './category-page-product-id-cache';

type ActiveCategoryPageProductScope = Exclude<
  CachedCategoryPageProductScope,
  { kind: 'none' }
>;

export function sanitizeLegacyCategorySearchTerm(categoryName: string): string {
  const trimmed = categoryName
    .trim()
    .replace(/^\*+|\*+$/g, '')
    .trim();
  if (!/[\p{L}\p{N}]/u.test(trimmed)) {
    return '';
  }

  const ilikeEscaped = trimmed.replace(/([\\%_])/g, '\\$1');
  return ilikeEscaped.replace(/([\\"])/g, '\\$1');
}

export function extractCategoryPageProductIds(data: unknown): string[] {
  return ((data || []) as Array<{ id?: string | null }>)
    .map((product) => product.id)
    .filter((id): id is string => Boolean(id));
}

export function buildCategoryPageProductIdsQuery(
  supabase: ReturnType<typeof getPublicSupabaseClient>,
  merchantId: string,
  scope: ActiveCategoryPageProductScope,
  selectOptions?: { count: 'exact'; head: boolean },
  filters?: CategoryPageProductFilters
) {
  const graphics = normalizeCategoryGraphicsValues(filters?.graphics);
  const graphicsJoin = buildCategoryGraphicsJoin(graphics);

  if (scope.kind === 'category') {
    return applyCategoryGraphicsPredicate(
      supabase
        .from('products')
        .select(
          `id, product_categories!inner(category_id)${graphicsJoin}`,
          selectOptions
        )
        .eq('merchant_id', merchantId)
        .eq('status', 'active')
        .in('product_categories.category_id', scope.categoryIds)
        .order('created_at', { ascending: false })
        .order('id', { ascending: true }),
      graphics
    );
  }

  if (scope.kind === 'legacy') {
    const sanitizedCategoryName = sanitizeLegacyCategorySearchTerm(
      scope.categoryName
    );
    if (!sanitizedCategoryName) {
      throw new Error(
        'Legacy category search term cannot be empty after sanitization'
      );
    }
    return applyCategoryGraphicsPredicate(
      supabase
        .from('products')
        .select(`id${graphicsJoin}`, selectOptions)
        .eq('merchant_id', merchantId)
        .eq('status', 'active')
        .or(
          `category.ilike."%${sanitizedCategoryName}%",brand.ilike."%${sanitizedCategoryName}%",name.ilike."%${sanitizedCategoryName}%"`
        )
        .order('created_at', { ascending: false })
        .order('id', { ascending: true }),
      graphics
    );
  }

  let query = applyCategoryGraphicsPredicate(
    supabase
      .from('products')
      .select(`id${graphicsJoin}`, selectOptions)
      .eq('merchant_id', merchantId)
      .eq('status', 'active'),
    graphics
  );

  switch (scope.collectionSlug) {
    case 'new-arrivals':
      query = query
        .order('created_at', { ascending: false })
        .order('id', { ascending: true });
      break;
    case 'best-sellers':
      query = query
        .order('average_rating', { ascending: false })
        .order('id', { ascending: true });
      break;
    case 'on-sale':
      query = query
        .not('compare_at_price', 'is', null)
        .order('updated_at', { ascending: false })
        .order('id', { ascending: true });
      break;
    case 'featured':
      query = query
        .order('price', { ascending: false })
        .order('id', { ascending: true });
      break;
  }

  return query;
}
