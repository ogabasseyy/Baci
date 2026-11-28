import type { FilterState } from '../components/CategoryFiltersSidebar';

function serializeList(values?: readonly string[]): string {
  return Array.isArray(values) ? [...values].sort().join(',') : '';
}

export function serializeCategoryAdRefreshKey(
  filters: Partial<FilterState> | undefined,
  currentPageNumber = 1,
  viewMode: 'grid' | 'list' = 'grid'
): string {
  const parts = [
    `p:${currentPageNumber}`,
    `v:${viewMode}`,
    `price:${filters?.minPrice ?? ''}-${filters?.maxPrice ?? ''}`,
    `brand:${serializeList(filters?.brand)}`,
    `cond:${serializeList(filters?.condition)}`,
    `stor:${serializeList(filters?.storage)}`,
    `ram:${serializeList(filters?.ram)}`,
    `gpu:${serializeList(filters?.graphics)}`,
    `col:${serializeList(filters?.colors)}`,
    `sim:${serializeList(filters?.simType)}`,
    `disp:${serializeList(filters?.displayType)}`,
    `size:${serializeList(filters?.displaySize)}`,
  ];

  return parts.join('|');
}
