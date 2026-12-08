import { resolveQuoteItemOrderAssignment } from './international-quote-items-match';
import { toQuoteComparableOrderItems } from './to-quote-comparable-order-items';
import type { ShipmentItem } from './types';

function normalizeText(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export interface InternationalOrderItemPairingCandidate {
  name: string | null;
  price?: number | string | null;
  quantity: number | null;
  product?: { name?: string | null } | { name?: string | null }[] | null;
  products?: { name?: string | null } | { name?: string | null }[] | null;
}

function readCatalogName(
  item: InternationalOrderItemPairingCandidate
): string | null {
  const related = item.product ?? item.products;
  const product = Array.isArray(related) ? related[0] : related;
  return product &&
    typeof product === 'object' &&
    typeof product.name === 'string'
    ? product.name
    : null;
}

/**
 * Resolve one-to-one pairings from each order item index to its matching
 * international quote item, preferring complete value+metadata assignments
 * and falling back cleanly with exact-name priority before catalog aliases.
 */
export function matchInternationalOrderItemsToQuote(
  orderItems: InternationalOrderItemPairingCandidate[],
  quoteItems: ShipmentItem[],
  isPhysicalMetadataValid: (
    orderIndex: number,
    quoteItem: ShipmentItem
  ) => boolean,
  validatedQuoteAssignment?: number[]
): (ShipmentItem | undefined)[] {
  if (quoteItems.length === 0) {
    return new Array<ShipmentItem | undefined>(orderItems.length).fill(
      undefined
    );
  }

  let quoteToOrder =
    validatedQuoteAssignment &&
    validatedQuoteAssignment.length === quoteItems.length
      ? validatedQuoteAssignment
      : null;

  if (!quoteToOrder) {
    const comparableOrderItems = toQuoteComparableOrderItems(orderItems, {
      quantityMode: 'original',
    });
    if (comparableOrderItems.length === orderItems.length) {
      quoteToOrder = resolveQuoteItemOrderAssignment(
        quoteItems,
        comparableOrderItems
      );
    }
  }

  if (quoteToOrder) {
    const matched = new Array<ShipmentItem | undefined>(orderItems.length).fill(
      undefined
    );
    for (let quoteIndex = 0; quoteIndex < quoteItems.length; quoteIndex++) {
      const orderIndex = quoteToOrder[quoteIndex];
      if (orderIndex >= 0 && orderIndex < orderItems.length) {
        matched[orderIndex] = quoteItems[quoteIndex];
      }
    }
    return matched;
  }

  const unmatchedQuoteItems = [...quoteItems];
  return orderItems.map((item, orderIndex) => {
    const itemName = normalizeText(item.name || 'Order item');
    const catalogName = normalizeText(readCatalogName(item));
    const quantity = Math.max(1, item.quantity ?? 1);
    const byQuantity = unmatchedQuoteItems
      .map((quoteItem, index) => ({
        index,
        quoteItem,
        quoteName: normalizeText(quoteItem.name),
      }))
      .filter(({ quoteItem }) => quoteItem.quantity === quantity);

    const exactMatches = byQuantity.filter(
      ({ quoteName }) => quoteName === itemName
    );
    const aliasMatches =
      catalogName && catalogName !== itemName
        ? byQuantity.filter(({ quoteName }) => quoteName === catalogName)
        : [];

    const matchIndex =
      exactMatches.find(({ quoteItem }) =>
        isPhysicalMetadataValid(orderIndex, quoteItem)
      )?.index ??
      aliasMatches.find(({ quoteItem }) =>
        isPhysicalMetadataValid(orderIndex, quoteItem)
      )?.index ??
      exactMatches[0]?.index ??
      aliasMatches[0]?.index ??
      -1;

    return matchIndex === -1
      ? undefined
      : unmatchedQuoteItems.splice(matchIndex, 1)[0];
  });
}
