import type { formatOgabasseySerpStartingPrice } from './ogabassey-pdp-serp-price-copy';

type StartingPrice = ReturnType<typeof formatOgabasseySerpStartingPrice>;

// Keep every model token. When no complete candidate fits, let the existing
// metadata builder use its normal title instead of clipping a spec or price.
export function compactOgabasseyPriceTitle(
  title: string,
  { amount, formattedAmount, label }: StartingPrice,
  maxLength: number
): string | null {
  if (
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    !title ||
    /₦|\bNGN\b/i.test(title)
  ) {
    return null;
  }

  const editorial = title.replace(/ [—|-] Ogabassey$/i, '');
  const product = editorial
    .replace(/ Prices? in Nigeria [–|] /i, ', ')
    .replace(/ Prices? in Nigeria\b/i, '')
    .trim();
  if (!product) return null;

  if (/ Prices? in Nigeria\b/i.test(editorial) && !product.includes(', ')) {
    const local = `${product} in Nigeria – ${label}`;
    if (local.length <= maxLength) return local;
  }

  const standard = `${product} – ${label}`;
  if (standard.length <= maxLength) return standard;

  const tight = `${product} ${label}`;
  if (tight.length <= maxLength) return tight;

  const compact = product
    .replace(/ \| /g, ' ')
    .replace(/\bCore (i[3579]|Ultra [579])\b/g, '$1')
    .replace(/\b(\d+GB) (\d+(?:GB|TB))\b/g, '$1/$2');
  const short = `${compact} ${label}`;
  if (short.length <= maxLength) return short;

  // Never round a later price just to squeeze it into the title.
  if (amount < 1_000_000 || amount % 10_000 !== 0) return null;
  const exact = label.replace(formattedAmount, `₦${amount / 1_000_000}M`);
  const abbreviated = `${compact} ${exact}`;
  return abbreviated.length <= maxLength ? abbreviated : null;
}
