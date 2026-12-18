import 'server-only';
import { JumiaProductsResponseSchema } from '@/schemas/jumia/catalog';

type ExactListing = Readonly<{
  productId: string;
  variationId: string;
  shopId: string;
  sellerSku: string;
  parentSku: string;
  variation: string;
  businessClientCode: string;
  countryCode: 'NG';
}>;

type CatalogObservation = Readonly<{
  /** The cursor on the trusted request, not the response's next token. */
  requestCursor: string | null;
  body: unknown;
}>;

/**
 * Checks identity and QC only. Supply expected identities from protected
 * creation settlement and the existing trusted destination, and a fresh
 * server-obtained exact-shop/SKU lookup. Freshness, response provenance and
 * query binding are the caller's responsibility; this function neither grants
 * permission to dispatch nor establishes the scope of any provider write.
 */
export function matchesCanonicalManualUpdateReadback(
  expected: ExactListing,
  { requestCursor, body }: CatalogObservation
): boolean {
  if (requestCursor !== null || expected.countryCode !== 'NG') return false;

  const parsed = JumiaProductsResponseSchema.safeParse(body);
  if (!parsed.success) return false;
  const { products, isLastPage, nextToken } = parsed.data;
  const [product] = products;
  if (
    !isLastPage ||
    nextToken !== null ||
    products.length !== 1 ||
    !product ||
    product.id !== expected.productId ||
    product.shop.id !== expected.shopId ||
    product.parentSku !== expected.parentSku
  ) {
    return false;
  }

  const seenIds = new Set([product.id.toLowerCase()]);
  const seenSkus = new Set<string>();
  const seenVariationValues = new Set<string>();
  let targetMatches = false;
  for (const entry of product.variations) {
    // UUID case aliases are collisions, not additional distinct variations.
    const id = entry.id.toLowerCase();
    if (
      seenIds.has(id) ||
      seenSkus.has(entry.sellerSku) ||
      seenVariationValues.has(entry.variation)
    ) {
      return false;
    }
    seenIds.add(id);
    seenSkus.add(entry.sellerSku);
    seenVariationValues.add(entry.variation);

    const [client] = entry.businessClients;
    if (
      entry.businessClients.length > 1 ||
      (client &&
        (client.code !== expected.businessClientCode ||
          client.countryCode !== expected.countryCode))
    ) {
      return false;
    }

    if (entry.sellerSku === expected.sellerSku) {
      targetMatches =
        entry.id === expected.variationId &&
        entry.variation === expected.variation &&
        client?.status === 'ACTIVE' &&
        client.qc.status === 'APPROVED';
    }
  }
  return targetMatches;
}
