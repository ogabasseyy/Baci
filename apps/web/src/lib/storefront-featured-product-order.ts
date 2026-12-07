export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Returns true when an ItemList `ListItem` entry explicitly represents an
 * out-of-stock product (either a single `OutOfStock` offer or an offer array
 * where every offer is `OutOfStock`).
 */
export function isOutOfStockListItem(entry: unknown): boolean {
  if (!isRecord(entry) || !isRecord(entry.item)) {
    return false;
  }

  const offers = entry.item.offers;
  if (Array.isArray(offers)) {
    return (
      offers.length > 0 &&
      offers.every(
        (offer) =>
          isRecord(offer) &&
          offer.availability === 'https://schema.org/OutOfStock'
      )
    );
  }

  return (
    isRecord(offers) && offers.availability === 'https://schema.org/OutOfStock'
  );
}

/**
 * Stably partitions an ItemList `mainEntity` so in-stock items precede
 * out-of-stock items while re-indexing `position` sequentially from 1.
 */
export function prioritizeInStockFeaturedList(
  mainEntity: Record<string, unknown>
): Record<string, unknown> {
  const items = mainEntity.itemListElement;
  if (!Array.isArray(items) || items.length < 2) {
    return mainEntity;
  }

  const inStock: unknown[] = [];
  const outOfStock: unknown[] = [];
  for (const item of items) {
    if (isOutOfStockListItem(item)) {
      outOfStock.push(item);
    } else {
      inStock.push(item);
    }
  }

  if (inStock.length === 0 || outOfStock.length === 0) {
    return mainEntity;
  }

  const ordered = [...inStock, ...outOfStock].map((entry, index) =>
    isRecord(entry) ? { ...entry, position: index + 1 } : entry
  );

  return {
    ...mainEntity,
    itemListElement: ordered,
  };
}
