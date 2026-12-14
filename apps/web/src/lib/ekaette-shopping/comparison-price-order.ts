// A reference to the pair the shopper saw, never an input to pricing.
// Match by ID because presentation may reorder or deduplicate cards.
export function comparisonPriceOrder(
  ids: readonly string[],
  products: readonly { id: string; price?: number | null }[]
) {
  if (ids.length !== 2 || ids[0] === ids[1] || products.length !== 2) return {};
  const [a, b] = ids.map((id) => products.find((p) => p.id === id)?.price);
  if (
    typeof a !== 'number' ||
    typeof b !== 'number' ||
    !Number.isFinite(a) ||
    !Number.isFinite(b) ||
    a <= 0 ||
    b <= 0 ||
    a === b
  )
    return {};
  return { lowerStartingPriceIndex: a < b ? 0 : 1 };
}
