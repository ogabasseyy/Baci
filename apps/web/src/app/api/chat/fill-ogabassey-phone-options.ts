import type { parsePhoneOptions } from './ogabassey-phone-options';

type Options = ReturnType<typeof parsePhoneOptions>;

export function fillMissingOptions(options: Options, fallback: Options) {
  return {
    storage: options.storage.length ? options.storage : fallback.storage,
    colors: options.colors.length ? options.colors : fallback.colors,
    conditions: options.conditions.length
      ? options.conditions
      : fallback.conditions,
  };
}
