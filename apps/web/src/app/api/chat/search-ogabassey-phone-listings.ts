import type { ChatProductResult } from '@/ai/chat-product-result';
import type { parsePhoneOptions } from './ogabassey-phone-options';

const CATALOG_PAGE_LIMIT = 10;

export async function searchOgabasseyPhoneListings(
  model: string,
  selection: ReturnType<typeof parsePhoneOptions>,
  search: (query: string, maxPrice?: number) => Promise<ChatProductResult[]>,
  maxPrice?: number
) {
  const family = model.startsWith('iphone se ')
    ? 'iphone se'
    : model.replace(/^galaxy (?=(?:note |z (?:fold|flip) ))/, '');
  const listings = await search(family).catch(() => null);
  if (!listings || listings.length < CATALOG_PAGE_LIMIT) return listings;

  const capacities = selection.storage.map((capacity) =>
    capacity >= 1024 && capacity % 1024 === 0
      ? `${capacity / 1024}TB`
      : `${capacity}GB`
  );
  const axes = [
    capacities,
    selection.colors,
    selection.conditions.map((condition) => condition.replace('_', ' ')),
  ];
  const fixed = axes.filter((values) => values.length === 1).flat();
  const alternatives = axes.filter((values) => values.length > 1).flat();
  const searches = alternatives.length
    ? [...new Set(alternatives)].slice(0, 6).map((option) => [...fixed, option])
    : fixed.length
      ? [fixed]
      : [];
  const configured = await Promise.all([
    ...searches.map((terms) =>
      search([family, ...terms].join(' ')).catch(() => [])
    ),
    ...(maxPrice === undefined
      ? []
      : [search(family, maxPrice).catch(() => [])]),
  ]);
  return [
    ...new Map(
      [...listings, ...configured.flat()].map((item) => [item.id, item])
    ).values(),
  ];
}
