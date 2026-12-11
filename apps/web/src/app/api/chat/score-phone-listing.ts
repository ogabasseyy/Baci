import {
  type ProductSelectionRequiredInput,
  requiresProductSelection,
} from '@baci/shared/lib';
import { matchesPhoneFinish } from './matches-phone-finish';
import { parsePhoneOptions } from './ogabassey-phone-options';

export function scorePhoneListing(
  product: ProductSelectionRequiredInput & { name: string },
  selection: ReturnType<typeof parsePhoneOptions>
) {
  const listing = parsePhoneOptions(product.name);
  const selectable = requiresProductSelection(product);
  let score = 0;
  for (const key of ['storage', 'conditions', 'colors'] as const) {
    const wanted: Array<string | number> = selection[key];
    const offered: Array<string | number> = listing[key];
    if (!wanted.length || !offered.length) continue;
    const matching =
      key === 'colors'
        ? listing.colors.some((finish) =>
            selection.colors.some((choice) =>
              matchesPhoneFinish(finish, choice)
            )
          )
        : offered.some((option) => wanted.includes(option));
    if (matching) score++;
    else if (!selectable) return null;
  }
  return score;
}
