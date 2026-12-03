import { requiresProductSelection } from '@baci/shared/lib';
import type { ChatAutoReplyProduct } from '@/ai/chat-auto-reply';
import type { ChatProductResult } from '@/ai/chat-product-result';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import type {
  ChatComparisonCard,
  ChatSpecHighlight,
} from '@/schemas/chat-auto-reply';

const MAX_SNAPSHOT_BYTES = 24_000;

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

export function enrichChatAutoReplyCard(
  card: ChatAutoReplyProduct,
  inspected?: ChatwootProductCard
): ChatAutoReplyProduct {
  if (!inspected) return card;
  const highlight = formatCardVariantHighlight(inspected);
  const fitsSnapshot =
    Buffer.byteLength(JSON.stringify(inspected)) <= MAX_SNAPSHOT_BYTES;
  return {
    ...card,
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
    return {
      slug: card.slug,
      name: card.name.slice(0, 120),
      ...(card.brand ? { brand: card.brand.slice(0, 80) } : {}),
      priceLabel: (card.priceLabel ?? 'Check options').slice(0, 80),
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
