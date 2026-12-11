import type { StorefrontAgentUiProduct } from '@baci/shared/contracts/storefront-agent-ui';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { normalizeCatalogModelPunctuation } from './fast-catalog-language';
import { isWifiOnlyConnectivity } from './fast-catalog-wifi';
import { formatPhoneStorage } from './format-phone-storage';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { matchesPhoneFinish } from './matches-phone-finish';

import { parsePhoneOptions } from './ogabassey-phone-options';

type Selection = ReturnType<typeof parsePhoneOptions>;
type Budget = { amount: number; exclusive: boolean };
const CONDITION_LABEL = { new: 'new', used: 'used', open_box: 'open box' };

export function summarizePhoneFacts(
  card: ChatwootProductCard,
  selection: Selection,
  budget: Budget | undefined,
  money: Intl.NumberFormat
): {
  name: string;
  line: string;
  min?: number;
  failure?: 'out_of_stock' | 'over_budget';
  storage: number[];
  selection?: StorefrontAgentUiProduct['selection'];
} {
  const listing = parsePhoneOptions(card.name);
  const listingCondition =
    card.condition ??
    (listing.conditions.length === 1
      ? (listing.conditions[0] as keyof typeof CONDITION_LABEL)
      : undefined);
  const variants = card.variants.length
    ? card.variants
    : [
        {
          attributes: {
            ...(listing.storage.length === 1
              ? { storage: `${listing.storage[0]} GB` }
              : {}),
            ...(listing.colors.length === 1
              ? { color: listing.colors[0] }
              : {}),
          } as Record<string, string>,
          availability: card.availability,
          condition: listingCondition,
          price: card.price,
        },
      ];
  const storageOf = (variant: (typeof variants)[number]) => {
    const attribute = variant.attributes.storage ?? variant.attributes.capacity;
    const storage =
      attribute === undefined
        ? listing.storage
        : parsePhoneOptions(attribute).storage;
    return storage.length === 1 ? storage[0] : 0;
  };
  const colorOf = ({ attributes }: (typeof variants)[number]) =>
    attributes.color ??
    attributes.colour ??
    (listing.colors.length === 1 ? listing.colors[0] : '');
  const conditionOf = (variant: (typeof variants)[number]) =>
    variant.condition ?? listingCondition;
  const candidates = variants.filter(
    (variant) =>
      !isWifiOnlyConnectivity(variant.attributes) &&
      (!selection.storage.length ||
        selection.storage.includes(storageOf(variant))) &&
      (!selection.colors.length ||
        selection.colors.some((choice) =>
          matchesPhoneFinish(colorOf(variant), choice)
        )) &&
      (!selection.conditions.length ||
        selection.conditions.includes(conditionOf(variant) ?? ''))
  );
  const selected = [
    ...selection.storage.map(formatPhoneStorage),
    ...selection.colors,
    ...selection.conditions.map((condition) => condition.replace('_', ' ')),
  ];
  const title = normalizeCatalogModelPunctuation(card.name);
  const [model] = card.variants.length ? matchOgabasseyPhoneModels(title) : [];
  const productName = model ? title.slice(0, model.end).trim() : card.name;
  const name = selected.length
    ? `${productName} (${selected.join(', ')})`
    : card.name;
  const available = candidates.filter(
    (variant) => variant.availability === 'in_stock'
  );
  const eligible = budget
    ? available.filter(({ price }) =>
        budget.exclusive ? price < budget.amount : price <= budget.amount
      )
    : available;
  if (!eligible.length) {
    const failure = !candidates.length
      ? undefined
      : available.length
        ? 'over_budget'
        : 'out_of_stock';
    const reason = !candidates.length
      ? 'I couldn’t verify that configuration in the catalog.'
      : available.length && budget
        ? `In stock, but no matching option meets your ${money.format(budget.amount)} budget.`
        : 'Out of stock for the requested options.';
    return {
      name,
      line: `${name} — ${reason}`,
      storage: [],
      ...(failure ? { failure } : {}),
    };
  }

  const min = Math.min(...eligible.map(({ price }) => price));
  const max = Math.max(...eligible.map(({ price }) => price));
  const storage = [...new Set(eligible.map(storageOf).filter(Boolean))].sort(
    (a, b) => a - b
  );
  const conditions = [
    ...new Set(
      eligible.flatMap((variant) => {
        const condition = conditionOf(variant);
        return condition ? [CONDITION_LABEL[condition]] : [];
      })
    ),
  ];
  const colors = [...new Set(eligible.map(colorOf).filter(Boolean))].slice(
    0,
    8
  );
  const details = [
    storage.length
      ? `Storage: ${storage.map(formatPhoneStorage).join(', ')}.`
      : '',
    conditions.length ? `Condition: ${conditions.join(', ')}.` : '',
    colors.length ? `Colors: ${colors.join(', ')}.` : '',
  ].filter(Boolean);
  const routeSelection: NonNullable<StorefrontAgentUiProduct['selection']> = {};
  if (selected.length) {
    const [first] = eligible;
    if (eligible.length === 1 && 'id' in first) {
      routeSelection.variant_id = first.id;
    } else {
      for (const axis of ['storage', 'capacity', 'color', 'colour'] as const) {
        const requested =
          axis === 'storage' || axis === 'capacity'
            ? selection.storage.length
            : selection.colors.length;
        const value = first.attributes[axis];
        if (
          requested &&
          value &&
          eligible.every(({ attributes }) => attributes[axis] === value)
        ) {
          routeSelection[axis] = value;
        }
      }
      const condition = conditionOf(first);
      // The product route requires a unique match for condition plus attributes.
      if (
        !Object.keys(routeSelection).length &&
        selection.conditions.length &&
        condition &&
        eligible.every((variant) => conditionOf(variant) === condition)
      ) {
        routeSelection.condition = condition;
      }
    }
  }
  return {
    name,
    ...(Object.keys(routeSelection).length
      ? { selection: routeSelection }
      : {}),
    line: `${name} — In stock, ${money.format(min)}${min < max ? `–${money.format(max)}` : ''}.${details.length ? ` ${details.join(' ')}` : ''}`,
    min,
    storage,
  };
}
