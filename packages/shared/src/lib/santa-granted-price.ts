/** Returns whole minor units only when the quoted major amount round-trips. */
export function exactSantaMinorUnits(price: number): number | null {
  const minor = Math.round(price * 100);
  return price >= 0 && Number.isSafeInteger(minor) && minor / 100 === price
    ? minor
    : null;
}

/** Rounds a proposed grant up so it never increases the discount. */
export function santaMinorUnits(price: number): number {
  return (
    exactSantaMinorUnits(price) ?? Math.max(0, Math.ceil(price * 100 - 1e-6))
  );
}

/**
 * Whether a model-granted Santa price fits the server-computed per-product
 * discount ceiling. Integer comparison avoids float rounding at exact
 * boundaries (e.g. a true 2% grant must not fail a 2% ceiling).
 */
export function isSantaGrantedPriceWithinCeiling(
  catalogPrice: number,
  grantedPrice: number,
  maxDiscountPercentage: number
): boolean {
  if (
    !(catalogPrice > 0) ||
    grantedPrice < 0 ||
    !(maxDiscountPercentage >= 0)
  ) {
    return false;
  }
  return (
    (catalogPrice - grantedPrice) * 100 <= maxDiscountPercentage * catalogPrice
  );
}
