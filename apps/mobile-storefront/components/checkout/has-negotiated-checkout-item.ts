/** Checks whether any line in the checkout basket carries an active negotiated price. */
export function hasNegotiatedCheckoutItem(
  items: readonly {
    price?: number | null;
    negotiatedPrice?: number | null;
    negotiationStatus?: string | null;
  }[]
): boolean {
  return items.some(
    (item) =>
      item.negotiationStatus === 'accepted' ||
      (item.negotiatedPrice != null &&
        item.negotiationStatus !== 'pending' &&
        item.negotiationStatus !== 'rejected' &&
        item.negotiatedPrice !== item.price)
  );
}
