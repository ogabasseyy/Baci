import type { parsePhoneOptions } from './ogabassey-phone-options';

type Options = ReturnType<typeof parsePhoneOptions>;

export function fillMissingOptions(
  options: Options,
  fallback: Options
): Options {
  const cleared = (['storage', 'colors', 'conditions'] as const).filter(
    (axis) =>
      options.cleared?.includes(axis) ||
      (!options[axis].length && fallback.cleared?.includes(axis))
  );
  return {
    storage: cleared.includes('storage')
      ? []
      : options.storage.length
        ? options.storage
        : fallback.storage,
    colors: cleared.includes('colors')
      ? []
      : options.colors.length
        ? options.colors
        : fallback.colors,
    conditions: cleared.includes('conditions')
      ? []
      : options.conditions.length
        ? options.conditions
        : fallback.conditions,
    ...(cleared.length ? { cleared } : {}),
  };
}
