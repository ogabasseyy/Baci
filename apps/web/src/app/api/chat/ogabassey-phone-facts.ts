import type { StorefrontAgentUiProduct } from '@baci/shared/contracts/storefront-agent-ui';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { normalizeCatalogModelPunctuation } from './fast-catalog-language';
import { isWifiOnlyConnectivity } from './fast-catalog-wifi';
import { formatPhoneStorage } from './format-phone-storage';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { matchesPhoneFinish } from './matches-phone-finish';

import { parsePhoneOptions } from './ogabassey-phone-options';

type Selection = ReturnType<typeof parsePhoneOptions> & { variantId?: string };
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
  offers?: {
    color?: string;
    gb: number;
    price: number;
    condition?: keyof typeof CONDITION_LABEL;
  }[];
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
      (!selection.variantId ||
        ('id' in variant && variant.id === selection.variantId)) &&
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
    // Relax one dimension at a time, retaining condition, stock and budget.
    // The alternatives are evidence for the shopper, never a selected SKU.
    const alternatives = variants.filter(
      (v) =>
        v.availability === 'in_stock' &&
        !isWifiOnlyConnectivity(v.attributes) &&
        (!selection.conditions.length ||
          selection.conditions.includes(conditionOf(v) ?? '')) &&
        (!budget ||
          (budget.exclusive
            ? v.price < budget.amount
            : v.price <= budget.amount))
    );
    const sizes = [
      ...new Set(
        alternatives
          .filter(
            (v) =>
              !selection.colors.length ||
              selection.colors.some((c) => matchesPhoneFinish(colorOf(v), c))
          )
          .map(storageOf)
          .filter(Boolean)
      ),
    ].sort((a, b) => a - b);
    const colors = [
      ...new Set(
        alternatives
          .filter(
            (v) =>
              !selection.storage.length ||
              selection.storage.includes(storageOf(v))
          )
          .map(colorOf)
          .filter(Boolean)
      ),
    ];
    const other =
      selection.storage.length && sizes.length
        ? `Available storage: ${sizes.map(formatPhoneStorage).join(', ')}.`
        : selection.colors.length && colors.length
          ? `Available colours: ${colors.slice(0, 8).join(', ')}.`
          : '';
    const known =
      card.variants.length > 0 &&
      variants.every(
        (v) =>
          (!selection.storage.length || storageOf(v)) &&
          (!selection.colors.length || colorOf(v)) &&
          (!selection.conditions.length || conditionOf(v))
      );
    const reason = !candidates.length
      ? known
        ? 'This combination isn’t listed.'
        : 'I couldn’t verify that configuration in the catalog.'
      : available.length && budget
        ? `In stock, but no matching option meets your ${money.format(budget.amount)} budget.`
        : 'Out of stock for the requested options.';
    return {
      name,
      line: [`${name}.`, reason, !selection.variantId && other]
        .filter(Boolean)
        .join(' '),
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
  // A starting price alone never identifies a colour or capacity. Only
  // retain the cheapest grade when the hardware options are identical.
  const attributes = eligible[0].attributes;
  const sameConfiguration = eligible.every(
    (variant) =>
      Object.keys(variant.attributes).length ===
        Object.keys(attributes).length &&
      Object.entries(attributes).every(
        ([key, value]) => variant.attributes[key] === value
      )
  );
  const quotedVariant =
    (selection.variantId || selected.length) && sameConfiguration
      ? eligible.find((variant) => variant.price === min && 'id' in variant)
      : undefined;
  return {
    name,
    ...(quotedVariant && 'id' in quotedVariant
      ? { selection: { variant_id: quotedVariant.id } }
      : {}),
    line: `${name} — In stock, ${money.format(min)}${min < max ? `–${money.format(max)}` : ''}.${details.length ? ` ${details.join(' ')}` : ''}`,
    min,
    storage,
    offers: eligible.map((variant) => ({
      color: selection.colors.length === 1 ? colorOf(variant) : undefined,
      gb: storageOf(variant),
      price: variant.price,
      condition: conditionOf(variant),
    })),
  };
}
