import { comparisonPriceOrder } from '@/lib/ekaette-shopping/comparison-price-order';
import { shoppingStateSchema } from '@/schemas/ekaette-shopping-state';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { parsePhoneOptions } from './ogabassey-phone-options';
import { omitPhoneOptions } from './omit-phone-options';

type VerifiedChoice = {
  id: string;
  name: string;
  price?: number;
  selection?: { variant_id: string } | null;
  option?: { attributes: Record<string, string>; condition?: string | null };
};

// Build the same preference snapshot Baci uses from verified catalogue
// fields. No shopper prose, model-generated claims, prices or stock.
export function vpsShoppingState(cards: VerifiedChoice[]) {
  if (!cards.length || cards.length > 2) return;
  const targets = [];
  for (const { name, selection, option } of cards) {
    const models = matchOgabasseyPhoneModels(name);
    if (models.length !== 1 || models[0].start !== 0) return;
    if (!!selection !== !!option) return;
    const attrs = option?.attributes;
    const capacity = attrs?.storage ?? attrs?.capacity;
    const storage = capacity ? parsePhoneOptions(capacity).storage : [];
    if (capacity && storage.length !== 1) return;
    const finish = (attrs?.color ?? attrs?.colour)?.trim().toLowerCase();
    // A title may repeat the SKU attributes. It cannot supply new ones.
    const suffix = name.slice(models[0].end).trim();
    if (suffix) {
      if (!selection || /[\p{L}\p{N}]/u.test(omitPhoneOptions(suffix))) return;
      const title = parsePhoneOptions(suffix);
      if (
        !(
          title.storage.length ||
          title.colors.length ||
          title.conditions.length
        ) ||
        title.storage.some((size) => !storage.includes(size)) ||
        title.colors.some((color) => color !== finish) ||
        title.conditions.some((condition) => condition !== option?.condition)
      )
        return;
    }
    targets.push({
      model: models[0].model,
      storage,
      colors: finish ? [finish] : [],
      conditions: option?.condition ? [option.condition] : [],
    });
  }
  const state = shoppingStateSchema.safeParse({
    version: 1,
    targets,
    budget: null,
    productIds: cards.map((c) => c.id),
    ...(cards.some((c) => c.selection)
      ? { variantIds: cards.map((c) => c.selection?.variant_id ?? null) }
      : {}),
    ...comparisonPriceOrder(
      cards.map((c) => c.id),
      cards
    ),
  });
  if (!state.success) return;
  const value = encodeURIComponent(JSON.stringify(state.data));
  if (value.length <= 3500) return value;
}
