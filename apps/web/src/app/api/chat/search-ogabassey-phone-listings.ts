import type { ChatProductResult } from '@/ai/chat-product-result';
import { getPhoneListingSearchTerms } from './get-phone-listing-search-terms';
import { isMatchingPhoneListing } from './is-matching-phone-listing';
import type { parsePhoneOptions } from './ogabassey-phone-options';

const CATALOG_PAGE_LIMIT = 10;
const GALAXY_NUMBERED_SERIES = /^galaxy (?=[samf]\d)/;

export async function searchOgabasseyPhoneListings(
  model: string,
  selection: ReturnType<typeof parsePhoneOptions>,
  search: (query: string, maxPrice?: number) => Promise<ChatProductResult[]>,
  budget?: { amount: number; exclusive: boolean }
) {
  // The RPC ceiling is inclusive. Lower a strict ceiling by machine precision.
  const maxPrice = budget
    ? budget.amount * (budget.exclusive ? 1 - Number.EPSILON : 1)
    : undefined;
  const family = model.startsWith('iphone se ')
    ? 'iphone se'
    : model.replace(/^galaxy (?=(?:note |z (?:fold|flip) ))/, '');
  const samsungAlias = GALAXY_NUMBERED_SERIES.test(family);
  const families = samsungAlias
    ? [family, family.replace(GALAXY_NUMBERED_SERIES, 'samsung ')]
    : [family];

  const pages = await Promise.all(
    families.map(async (query) => ({
      query,
      listings: await search(query).catch(() => null),
    }))
  );
  const listings = pages.flatMap((page) => page.listings ?? []);

  const fullPages = pages.filter(
    (page) => (page.listings?.length ?? 0) >= CATALOG_PAGE_LIMIT
  );
  // If both brand spellings fill a page, search their shared model token.
  // Every resulting listing still goes through exact model and option checks.
  const configuredFamily =
    fullPages.length > 1
      ? family.replace(GALAXY_NUMBERED_SERIES, '')
      : fullPages[0]?.query;
  const configurations = configuredFamily
    ? getPhoneListingSearchTerms(selection)
    : undefined;

  const configured = await Promise.all([
    ...(configurations?.terms.map((terms) => {
      const query = [configuredFamily, ...terms].join(' ');
      const result =
        maxPrice === undefined ? search(query) : search(query, maxPrice);
      return result.catch(() => null);
    }) ?? []),
    ...(maxPrice === undefined
      ? []
      : fullPages.map(({ query }) =>
          search(query, maxPrice).catch(() => null)
        )),
  ]);
  const candidates = [...listings, ...configured.flatMap((page) => page ?? [])];
  return {
    listings: [...new Map(candidates.map((item) => [item.id, item])).values()],
    incomplete:
      configurations?.exhaustive === false ||
      pages.some((page) => page.listings === null) ||
      configured.includes(null) ||
      (fullPages.length > 0 &&
        !candidates.some((item) => isMatchingPhoneListing(item, model))),
  };
}
