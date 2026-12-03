import { requiresProductSelection } from '@baci/shared/lib';
import type { ChatAutoReplyProduct } from '@/ai/chat-auto-reply';
import type { ChatProductResult } from '@/ai/chat-product-result';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import type {
  ChatComparisonCard,
  ChatSpecHighlight,
} from '@/schemas/chat-auto-reply';
import { projectChatProductCard } from './project-chat-product-card';

const MAX_SNAPSHOT_BYTES = 24_000;
const UTF8_ENCODER = new TextEncoder();

export function formatCardVariantHighlight(
  product: ChatwootProductCard | undefined
): string | undefined {
  if (!product || product.variants.length === 0) return undefined;
  const inStock = product.variants.filter((v) => v.availability === 'in_stock');
  const source = inStock.length > 0 ? inStock : product.variants;

  const conditions = [
    ...new Set(
      source
        .map((v) => v.condition)
        .filter((c): c is NonNullable<typeof c> => Boolean(c))
        .map((c) =>
          c === 'open_box' ? 'Open Box' : c === 'new' ? 'New' : 'Used'
        )
    ),
  ];

  const storageValues = [
    ...new Set(
      source.flatMap((v) =>
        Object.entries(v.attributes)
          .filter(([key]) => /storage|capacity|rom|ram|memory|size/i.test(key))
          .map(([, val]) => val.trim())
          .filter(Boolean)
      )
    ),
  ].slice(0, 3);

  const parts: string[] = [];
  if (conditions.length > 0) parts.push(conditions.join('/'));
  if (storageValues.length > 0) parts.push(storageValues.join(', '));
  if (parts.length === 0 && inStock.length > 0) {
    parts.push(
      `${inStock.length} ${inStock.length === 1 ? 'option' : 'options'} in stock`
    );
  }
  const summary = parts.join(' · ').trim();
  return summary ? summary.slice(0, 120) : undefined;
}

function formatMoneyLabel(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString('en-NG')}`;
  }
}

function formatInspectedPriceLabel(
  inspected: ChatwootProductCard
): string | undefined {
  const inStock = inspected.variants.filter(
    (v) => v.availability === 'in_stock'
  );
  const pricedVariants = inStock.length > 0 ? inStock : inspected.variants;
  const prices = pricedVariants
    .map((v) => v.price)
    .filter((price) => Number.isFinite(price) && price >= 0);
  const amount = prices.length > 0 ? Math.min(...prices) : inspected.price;
  if (!Number.isFinite(amount) || amount < 0) return undefined;
  const formatted = formatMoneyLabel(amount, inspected.currency);
  return inspected.variants.length > 0 ? `From ${formatted}` : formatted;
}

export function enrichChatAutoReplyCard(
  card: ChatAutoReplyProduct,
  inspected?: ChatwootProductCard
): ChatAutoReplyProduct {
  if (!inspected) return card;
  const highlight = formatCardVariantHighlight(inspected);
  const priceLabel = formatInspectedPriceLabel(inspected) ?? card.priceLabel;
  const fitsSnapshot =
    UTF8_ENCODER.encode(JSON.stringify(inspected)).length <= MAX_SNAPSHOT_BYTES;
  return {
    ...card,
    ...(priceLabel ? { priceLabel } : {}),
    ...(inspected.image && !card.imageUrl ? { imageUrl: inspected.image } : {}),
    ...(highlight ? { highlight } : {}),
    ...(fitsSnapshot ? { initialProduct: inspected } : {}),
  };
}

function resolveCatalogAvailability(
  product: ChatProductResult | undefined
): 'in_stock' | 'out_of_stock' | 'check_options' {
  if (!product) return 'check_options';
  if (requiresProductSelection(product)) return 'check_options';
  if (product.manage_stock === false) return 'in_stock';
  if (product.stock === null) return 'check_options';
  return product.stock > 0 ? 'in_stock' : 'out_of_stock';
}

export function buildComparisonCard(input: {
  cards: readonly ChatAutoReplyProduct[];
  inspectedProducts?: ReadonlyMap<string, ChatwootProductCard>;
  catalogProducts?: ReadonlyMap<string, ChatProductResult>;
  specHighlights?: readonly ChatSpecHighlight[];
}): ChatComparisonCard | undefined {
  if (input.cards.length < 2) return undefined;
  const specBySlug = new Map<string, string>();
  for (const spec of input.specHighlights ?? []) {
    if (spec.productSlug && !specBySlug.has(spec.productSlug.toLowerCase())) {
      specBySlug.set(
        spec.productSlug.toLowerCase(),
        spec.summary.slice(0, 280)
      );
    }
  }

  const items = input.cards.slice(0, 3).map((card) => {
    const slugKey = card.slug.toLowerCase();
    const inspected = input.inspectedProducts?.get(slugKey);
    const catalogProduct = input.catalogProducts?.get(slugKey);
    const availability: 'in_stock' | 'out_of_stock' | 'check_options' =
      inspected
        ? inspected.availability
        : resolveCatalogAvailability(catalogProduct);
    const variantSummary =
      card.highlight ?? formatCardVariantHighlight(inspected);
    const specSummary = specBySlug.get(card.slug.toLowerCase());
    const priceLabel =
      (inspected ? formatInspectedPriceLabel(inspected) : undefined) ??
      card.priceLabel ??
      'Check options';
    return {
      slug: card.slug,
      name: card.name.slice(0, 120),
      ...(card.brand ? { brand: card.brand.slice(0, 80) } : {}),
      priceLabel: priceLabel.slice(0, 80),
      availability,
      ...(variantSummary
        ? { variantSummary: variantSummary.slice(0, 180) }
        : {}),
      ...(specSummary ? { specSummary } : {}),
    };
  });

  return {
    title: 'Compare options',
    items,
  };
}

export function resolveAutoReplyCardsAndComparison(input: {
  canShowCards: boolean;
  currency?: string;
  merchantSlug: string;
  catalogProducts: readonly ChatProductResult[];
  discoveredProducts: readonly ChatProductResult[];
  canSelectSlugs: boolean;
  productSlugs?: readonly string[];
  namedProduct?: ChatProductResult;
  preferCatalogFallback: boolean;
  inspectedProducts?: ReadonlyMap<string, ChatwootProductCard>;
  specHighlights?: readonly ChatSpecHighlight[];
}): {
  cards: ChatAutoReplyProduct[];
  comparisonCard?: ChatComparisonCard;
} {
  const listedProducts = new Map<string, ChatProductResult>();
  const addCatalog = () => {
    for (const item of input.catalogProducts.slice(0, 5)) {
      if (item.slug) listedProducts.set(item.slug, item);
    }
  };
  const addDiscovered = () => {
    for (const item of input.discoveredProducts) {
      if (item.slug) listedProducts.set(item.slug, item);
    }
  };
  if (input.preferCatalogFallback) {
    addDiscovered();
    addCatalog();
  } else {
    addCatalog();
    addDiscovered();
  }
  const selected =
    input.canSelectSlugs && input.productSlugs?.length
      ? [...new Set(input.productSlugs)].flatMap((slug) => {
          const item = listedProducts.get(slug);
          return item ? [item] : [];
        })
      : [];
  const picks = selected.length
    ? selected
    : input.namedProduct
      ? [
          (input.namedProduct.slug
            ? listedProducts.get(input.namedProduct.slug)
            : undefined) ?? input.namedProduct,
        ]
      : input.preferCatalogFallback
        ? input.catalogProducts.slice(0, 3)
        : [];
  const currency = input.currency;
  const cards =
    input.canShowCards && currency
      ? picks.flatMap((item) => {
          const card = projectChatProductCard(
            item,
            input.merchantSlug,
            currency
          );
          return card
            ? [
                enrichChatAutoReplyCard(
                  card,
                  input.inspectedProducts?.get(card.slug.toLowerCase())
                ),
              ]
            : [];
        })
      : [];
  const catalogBySlug = new Map(
    [...listedProducts.entries()].map(([slug, item]) => [
      slug.toLowerCase(),
      item,
    ])
  );
  const comparisonCard =
    cards.length >= 2
      ? buildComparisonCard({
          cards,
          inspectedProducts: input.inspectedProducts,
          catalogProducts: catalogBySlug,
          specHighlights: input.specHighlights,
        })
      : undefined;
  return { cards, comparisonCard };
}
