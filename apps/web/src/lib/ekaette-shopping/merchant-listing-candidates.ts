import type { ChatProductResult } from '@/ai/chat-product-result';
import {
  handleGetProductDetails,
  handleSearchProducts,
} from '@/ai/chat-tool-handlers';
import { catalogSearchCeiling } from '@/app/api/chat/catalog-budget-limit';
import { merchantSearchTerms } from '@/app/api/chat/catalog-search-terms';
import { comparisonSeparator } from '@/app/api/chat/get-ogabassey-comparison-clause';
import { COMPARISON_REQUEST } from '@/app/api/chat/get-referenced-phone-comparison-clauses';
import { merchantConstraint } from '@/app/api/chat/merchant-constraint';
import { listingFamily } from '@/app/api/chat/merchant-offer';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import type { Advice } from './shopping-advice';

type Catalogue = NonNullable<ShoppingState['catalogue']>;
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

export async function merchantListingCandidates(input: {
  text: string;
  tenant: AgenticChatTenant;
  family: Catalogue['family'];
  advice: Advice;
  limit: ShoppingState['budget'];
  signal: AbortSignal;
  saved?: Catalogue;
  categoryRequest: boolean;
}) {
  const { text, tenant, signal, family, advice, saved, limit } = input;
  const belongs = (p: ChatProductResult) =>
    p.status === 'active' && listingFamily(p) === family;
  if (saved) {
    const slots = positions(saved, advice).map((i) =>
      i === undefined ? null : saved.slots[i]
    );
    if (slots.length > 2 || slots.some((slot) => !slot)) return;
    const requested = slots.filter((s): s is Slot => !!s);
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
    return { products, slots: requested, pinned: true };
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
  const separator = comparisonSeparator(text);
  if (separator) {
    const queries = [
      text.slice(0, separator.index),
      text.slice(separator.index + separator[0].length),
    ].map((part) =>
      merchantSearchTerms(
        part.replace(COMPARISON_REQUEST, ' '),
        tenant.currencyCode
      )
    );
    if (queries.some((q) => !q)) return;
    const groups = await Promise.all(
      queries.map(async (query) => {
        const identifies = merchantConstraint(query);
        return (await search(query)).filter((item) => identifies(item));
      })
    );
    if (
      groups.some((group) => group.length !== 1) ||
      groups[0][0].id === groups[1][0].id
    )
      return;
    return { products: groups.flat(), pinned: true };
  }
  return;
}
