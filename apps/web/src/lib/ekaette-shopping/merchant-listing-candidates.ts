import { z } from 'zod';
import type { ChatProductResult } from '@/ai/chat-product-result';
import {
  handleGetProductDetails,
  handleSearchProducts,
} from '@/ai/chat-tool-handlers';
import { catalogSearchCeiling } from '@/app/api/chat/catalog-budget-limit';
import { merchantSearchTerms } from '@/app/api/chat/catalog-search-terms';
import { catalogConnectivity } from '@/app/api/chat/fast-catalog-language';
import { comparisonSeparator } from '@/app/api/chat/get-ogabassey-comparison-clause';
import { COMPARISON_REQUEST } from '@/app/api/chat/get-referenced-phone-comparison-clauses';
import {
  merchantConstraint,
  merchantOptions,
} from '@/app/api/chat/merchant-constraint';
import { listingFamily } from '@/app/api/chat/merchant-offer';
import { omitPhoneOptions } from '@/app/api/chat/omit-phone-options';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { validatedOptions } from './catalogue-operands';
import type { Advice } from './shopping-advice';

type Catalogue = NonNullable<ShoppingState['catalogue']>;
export type ListingFocus = { id: string; variantId?: unknown };
type Slot = NonNullable<Catalogue['slots'][number]>;

function positions(catalogue: Catalogue, advice: Advice) {
  // A focused item is only one side of a comparison. It must never
  // reduce a two-product operation to a one-product lookup.
  if (advice.action === 'compare') return catalogue.slots.map((_, i) => i);
  switch (advice.subject) {
    case 'first':
    case 'original':
      return [0];
    case 'second':
      return [1];
    case 'recommendation':
      return catalogue.recommended === undefined
        ? catalogue.slots.map((_, i) => i)
        : [catalogue.recommended];
    default:
      return catalogue.slots.map((_, i) => i);
  }
}

// Bind both operands before considering a checkpoint. A missing product
// in a fresh pair cannot be filled from the previous display.
export function listingOperands(text: string, currency: string) {
  const separator = comparisonSeparator(text);
  if (!separator) return;
  const pair = [
    text.slice(0, separator.index),
    text.slice(separator.index + separator[0].length),
  ].map((part) => {
    const raw = part.replace(COMPARISON_REQUEST, ' ');
    const { operand, wifiOnly } = catalogConnectivity(raw);
    return { query: merchantSearchTerms(operand, currency), wifiOnly };
  });
  return pair.every(({ query }) => !!query) ? pair : undefined;
}

export async function merchantListingCandidates(input: {
  pair?: ReturnType<typeof listingOperands>;
  tenant: AgenticChatTenant;
  family: Catalogue['family'];
  advice: Advice;
  limit: ShoppingState['budget'];
  signal: AbortSignal;
  saved?: Catalogue;
  focus?: ListingFocus;
  focusIndex?: number;
  categoryRequest: boolean;
}) {
  const { pair, tenant, signal, family, advice, saved, limit } = input;
  const belongs = (p: ChatProductResult) =>
    p.status === 'active' && listingFamily(p) === family;
  if (saved) {
    const indices =
      input.focusIndex === undefined
        ? positions(saved, advice)
        : [input.focusIndex];
    const slots = indices.map((i) => (i === undefined ? null : saved.slots[i]));
    if (slots.length > 2 || slots.some((slot) => !slot)) return;
    const requested = slots.filter((s): s is Slot => !!s);
    // A focused card can change a slot's configuration, never its parent.
    // Resolve this request through the same scoped product and SKU reads
    // as any other edit. No client-supplied slot goes into the receipt.
    const focus = input.focus;
    if (focus?.variantId != null) {
      const index = requested.findIndex((slot) => slot.productId === focus.id);
      if (index >= 0) {
        const variantId = z.guid().safeParse(focus.variantId).data;
        if (!variantId) return;
        requested[index] = { ...requested[index], variantId };
      }
    }
    const rows = await Promise.all(
      requested.map((slot) =>
        handleGetProductDetails(
          { productId: slot.productId },
          tenant,
          signal,
          'throw'
        )
      )
    );
    const products = rows.filter(
      (p, i): p is ChatProductResult =>
        !!p && p.id === requested[i].productId && belongs(p)
    );
    if (
      products.length !== requested.length ||
      new Set(products.map((p) => p.id)).size !== products.length
    )
      return;
    return { products, slots: requested, indices, pinned: true };
  }
  // The worker already selected the operation. Reuse the catalogue's
  // operand boundaries and verify each requested product independently.
  // An unrelated bestseller cannot occupy the other product's slot.
  const search = async (query: string) => {
    const { products } = await handleSearchProducts(
      { query, ...(limit ? { maxPrice: catalogSearchCeiling(limit) } : {}) },
      tenant,
      signal,
      'ranked-option-price'
    );
    return [
      ...new Map(products.filter(belongs).map((row) => [row.id, row])).values(),
    ];
  };
  if (input.categoryRequest)
    return { products: await search(family), pinned: false };

  if (!pair) return;
  const choices = await Promise.all(
    pair.map(async ({ query, wifiOnly }) => {
      const identifies = merchantConstraint(query);
      const candidates = (await search(query)).filter((item) =>
        identifies(item)
      );
      // A parent may be indexed separately from the selected SKU. Only
      // discovery can relax the query. Verify against the entire operand.
      const parent = omitPhoneOptions(query).trim();
      if (!candidates.length && parent && parent !== query)
        candidates.push(
          ...(await search(parent)).filter((item) => identifies(item))
        );
      if (candidates.length !== 1) return;
      const item = candidates[0];
      const selection = validatedOptions(merchantOptions(query, item));
      if (!selection) return;
      return { item, selection, wifiOnly };
    })
  );
  const [first, second] = choices;
  if (!first || !second || first.item.id === second.item.id) return;
  const operands = [first, second];
  return { products: operands.map((row) => row.item), operands, pinned: true };
}
