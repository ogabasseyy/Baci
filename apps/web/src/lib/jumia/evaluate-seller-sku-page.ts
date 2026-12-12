import { JumiaProductsResponseSchema } from '@/schemas/jumia/catalog';
import { jumiaPreflightCursorSchema } from '@/schemas/jumia/preflight-cursor';

type SellerSkuPageDecision =
  | { status: 'found' }
  | { status: 'continue'; nextToken: string }
  | { status: 'exhausted' }
  | { status: 'inconclusive' };

/**
 * Evaluate one Retrieve Products page for a trusted shop/SKU query. The caller
 * supplies all tokens already used in the same lookup, including this page's
 * request token. Only a contiguous scan from the first page may use
 * `exhausted` as evidence of absence. A match blocks creation; it does not
 * establish business-client identity or authorize linking.
 */
export function evaluateSellerSkuPage(
  response: unknown,
  query: { shopId: string; sellerSku: string; seenTokens: ReadonlySet<string> }
): SellerSkuPageDecision {
  if (!query.shopId.trim() || !query.sellerSku.trim()) {
    return { status: 'inconclusive' };
  }
  const result = JumiaProductsResponseSchema.safeParse(response);
  if (!result.success) return { status: 'inconclusive' };

  const { products, isLastPage, nextToken } = result.data;
  const noMatch: SellerSkuPageDecision = isLastPage
    ? { status: 'exhausted' }
    : nextToken !== null &&
        jumiaPreflightCursorSchema.safeParse(nextToken).success &&
        !query.seenTokens.has(nextToken)
      ? { status: 'continue', nextToken }
      : { status: 'inconclusive' };
  if (noMatch.status === 'inconclusive') return noMatch;

  let found = false;
  for (const product of products) {
    if (product.shop.id !== query.shopId || !product.variations.length) {
      return { status: 'inconclusive' };
    }
    if (product.variations.some((item) => item.sellerSku === query.sellerSku)) {
      found = true;
    }
  }
  return found ? { status: 'found' } : noMatch;
}
