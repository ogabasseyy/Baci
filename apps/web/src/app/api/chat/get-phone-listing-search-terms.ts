import type { parsePhoneOptions } from './ogabassey-phone-options';

const MAX_CONFIGURED_SEARCHES = 6;

export function getPhoneListingSearchTerms(
  selection: ReturnType<typeof parsePhoneOptions>
) {
  const capacities = selection.storage.map((capacity) =>
    capacity >= 1024 && capacity % 1024 === 0
      ? `${capacity / 1024}TB`
      : `${capacity}GB`
  );
  const choices = [
    capacities,
    selection.colors,
    selection.conditions.map((condition) => condition.replace('_', ' ')),
  ]
    .filter((options) => options.length)
    .map((options) => [...new Set(options)]);
  if (!choices.length) return { terms: [], exhaustive: true };
  const exhaustive =
    choices.reduce((count, axis) => count * axis.length, 1) <=
    MAX_CONFIGURED_SEARCHES;
  const axes = choices.map((axis) => axis.slice(0, MAX_CONFIGURED_SEARCHES));

  let combinations: string[][] = [[]];
  for (const axis of axes) {
    combinations = axis.flatMap((option) =>
      combinations.map((terms) => [...terms, option])
    );
  }
  if (combinations.length <= MAX_CONFIGURED_SEARCHES)
    return { terms: combinations, exhaustive };

  // Cover every choice before spending remaining queries on more combinations.
  const coverage = Array.from(
    { length: Math.max(...axes.map((axis) => axis.length)) },
    (_, index) => axes.map((axis) => axis[index % axis.length])
  );
  const represented = new Set(coverage.map((terms) => JSON.stringify(terms)));
  return {
    terms: [
      ...coverage,
      ...combinations.filter(
        (terms) => !represented.has(JSON.stringify(terms))
      ),
    ].slice(0, MAX_CONFIGURED_SEARCHES),
    exhaustive,
  };
}
