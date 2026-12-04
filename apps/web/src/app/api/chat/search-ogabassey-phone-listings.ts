import type { ChatProductResult } from '@/ai/chat-product-result';
import type { parsePhoneOptions } from './ogabassey-phone-options';

const CATALOG_PAGE_LIMIT = 10;

export async function searchOgabasseyPhoneListings(
  model: string,
  selection: ReturnType<typeof parsePhoneOptions>,
  search: (query: string) => Promise<ChatProductResult[]>
) {
  const family = model.startsWith('iphone se ') ? 'iphone se' : model;
  const listings = await search(family).catch(() => null);
  if (!listings || listings.length < CATALOG_PAGE_LIMIT) return listings;

  const [capacity] = selection.storage;
  const [color] = selection.colors;
  const [condition] = selection.conditions;
  const storage =
    capacity >= 1024 && capacity % 1024 === 0
      ? `${capacity / 1024}TB`
      : `${capacity}GB`;
  const qualifiers = [
    selection.storage.length === 1 ? storage : '',
    selection.colors.length === 1 ? color : '',
    selection.conditions.length === 1 ? condition.replace('_', ' ') : '',
  ].filter(Boolean);
  if (!qualifiers.length) return listings;

  const configured = await search([family, ...qualifiers].join(' ')).catch(
    () => []
  );
  return [
    ...new Map(
      [...listings, ...configured].map((item) => [item.id, item])
    ).values(),
  ];
}
