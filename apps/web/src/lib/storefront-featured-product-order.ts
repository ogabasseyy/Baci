export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const OUT_OF_STOCK_AVAILABILITY_TOKENS = new Set([
  'outofstock',
  'discontinued',
  'soldout',
]);

const IN_STOCK_AVAILABILITY_TOKENS = new Set([
  'instock',
  'limitedavailability',
  'onlineonly',
  'preorder',
  'presale',
  'backorder',
  'instoreonly',
]);

function normalizeAvailabilityToken(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  const normalized = trimmed
    .replace(/^https?:\/\/schema\.org\//i, '')
    .toLowerCase();
  return normalized || null;
}

type OfferAvailabilityBucket = 'in_stock' | 'unknown' | 'out_of_stock';

function classifyListItemAvailability(entry: unknown): OfferAvailabilityBucket {
  if (!isRecord(entry) || !isRecord(entry.item)) {
    return 'unknown';
  }

  const rawOffers = entry.item.offers;
  const offers = Array.isArray(rawOffers)
    ? rawOffers
    : isRecord(rawOffers)
      ? [rawOffers]
      : [];

  if (offers.length === 0) {
    return 'unknown';
  }

  let hasInStock = false;
  let allOutOfStock = true;
  for (const offer of offers) {
    const token = isRecord(offer)
      ? normalizeAvailabilityToken(offer.availability)
      : null;
    if (token && IN_STOCK_AVAILABILITY_TOKENS.has(token)) {
      hasInStock = true;
      allOutOfStock = false;
    } else if (!token || !OUT_OF_STOCK_AVAILABILITY_TOKENS.has(token)) {
      allOutOfStock = false;
    }
  }

  if (hasInStock) return 'in_stock';
  if (allOutOfStock) return 'out_of_stock';
  return 'unknown';
}

/**
 * Returns true when an ItemList `ListItem` entry explicitly represents an
 * out-of-stock product (either a single `OutOfStock` offer or an offer array
 * where every offer is `OutOfStock`, supporting both http/https schema.org
 * URLs and bare Schema.org availability tokens).
 */
export function isOutOfStockListItem(entry: unknown): boolean {
  return classifyListItemAvailability(entry) === 'out_of_stock';
}

/**
 * Stably partitions an ItemList `mainEntity` into affirmative in-stock items,
 * unknown-availability items (kept in original relative order rather than
 * promoted above known in-stock items), and out-of-stock items, re-indexing
 * `position` sequentially from 1 when order changes.
 */
export function prioritizeInStockFeaturedList(
  mainEntity: Record<string, unknown>
): Record<string, unknown> {
  const items = mainEntity.itemListElement;
  if (!Array.isArray(items) || items.length < 2) {
    return mainEntity;
  }

  const inStock: unknown[] = [];
  const unknown: unknown[] = [];
  const outOfStock: unknown[] = [];
  for (const item of items) {
    const bucket = classifyListItemAvailability(item);
    if (bucket === 'in_stock') {
      inStock.push(item);
    } else if (bucket === 'out_of_stock') {
      outOfStock.push(item);
    } else {
      unknown.push(item);
    }
  }

  const combined = [...inStock, ...unknown, ...outOfStock];
  if (combined.every((entry, index) => entry === items[index])) {
    return mainEntity;
  }

  const ordered = combined.map((entry, index) =>
    isRecord(entry) ? { ...entry, position: index + 1 } : entry
  );

  return {
    ...mainEntity,
    itemListElement: ordered,
  };
}
