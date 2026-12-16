// Input is a single merchant's already verified, eligible inventory. A tier
// is a comparable numeric capacity supplied by the vertical's adapter.
export function chooseMerchantOffer<
  T extends { index: number; price: number; tier: number },
>(
  offers: readonly T[],
  floor: number,
  choice: number | null,
  tiers?: readonly (number | null)[],
  minimizePrice = false
) {
  const valid = offers.filter(
    (o) =>
      Number.isFinite(o.price) &&
      o.price > 0 &&
      Number.isFinite(o.tier) &&
      o.tier > 0
  );
  if (!valid.length) return null;
  const suitable = valid.filter((o) => o.tier >= floor);
  const byValue = (a: T, b: T) => a.price - b.price || b.tier - a.tier;
  const maximum = valid.reduce((size, o) => Math.max(size, o.tier), 0);
  const pool = suitable.length
    ? suitable
    : valid.filter((o) => o.tier === maximum);
  // Model output identifies existing offers only. Validate both sides before
  // accepting the explanation, including the alternative it compares against.
  // Explicit requirements have already filtered valid offers. The workload floor is a fallback preference only.
  // When the model can't establish a winner it may still have evaluated
  // a valid pair. Break the tie within that pair, not across unrelated tiers.
  const quoted = valid.filter((o) => o.tier === tiers?.[o.index]).sort(byValue);
  const selected =
    choice === null ? quoted[0] : quoted.find((o) => o.index === choice);
  const alternative = quoted.find((o) => o.index !== selected?.index);
  // A null peer reflects a confirmed exclusion only when no competing
  // offer exists. Never let the model omit an eligible comparison.
  const onlyEligible =
    selected &&
    tiers?.length === 2 &&
    tiers[1 - selected.index] === null &&
    valid.every((o) => o.index === selected.index);
  const cheapest = pool.sort(byValue)[0];
  if (
    selected &&
    (alternative || onlyEligible) &&
    (!minimizePrice || selected.price === cheapest.price)
  ) {
    return { best: selected, peer: alternative, matched: true };
  }
  const best =
    (!tiers && !minimizePrice
      ? pool.find((o) => o.index === choice)
      : undefined) ?? cheapest;
  const others = valid.filter((o) => o.index !== best.index);
  const peer =
    others.filter((o) => o.tier >= floor).sort(byValue)[0] ??
    others.sort((a, b) => b.tier - a.tier || byValue(a, b))[0];
  return { best, peer, matched: false };
}
