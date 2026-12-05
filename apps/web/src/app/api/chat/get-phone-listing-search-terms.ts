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
  const axes = [
    capacities,
    selection.colors,
    selection.conditions.map((condition) => condition.replace('_', ' ')),
  ];
  let combinations: string[][] = [[]];
  for (const axis of axes) {
    const choices = [...new Set(axis)].slice(0, MAX_CONFIGURED_SEARCHES);
    if (choices.length) {
      combinations = choices
        .flatMap((option) => combinations.map((terms) => [...terms, option]))
        .slice(0, MAX_CONFIGURED_SEARCHES);
    }
  }
  return combinations.filter((terms) => terms.length);
}
