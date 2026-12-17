import type { JumiaProduct } from '@/schemas/jumia/catalog';
import { JumiaProductsResponseSchema } from '@/schemas/jumia/catalog';
import {
  JUMIA_HISTORY_MAX_ROWS,
  JumiaHistoryCountrySchema,
  JumiaHistoryExactTextSchema,
  type JumiaHistoryLifecycleScope,
  JumiaHistoryLifecycleScopeSchema,
  type JumiaHistoryProductSnapshot,
  type JumiaHistoryQc,
} from '@/schemas/jumia/history-lifecycle';

type BusinessClient =
  JumiaHistoryProductSnapshot['variations'][number]['businessClients'][number];
const EVIDENCE = 'Saved, unverified';
const UNAVAILABLE = Object.freeze({
  kind: 'unavailable',
  evidence: EVIDENCE,
} as const);

const listingByStatus = {
  ACTIVE: 'active',
  INACTIVE: 'inactive',
  DELETED: 'deleted',
} as const satisfies Record<BusinessClient['status'], string>;

export type JumiaHistoryLifecycleListing = Readonly<{
  product: 'found';
  clientListing: (typeof listingByStatus)[keyof typeof listingByStatus];
  qc: JumiaHistoryQc;
  visibility: 'visible' | 'not-visible';
}>;

function reportedQc(status: string): JumiaHistoryQc {
  switch (status) {
    case 'APPROVED':
      return 'approved';
    case 'PENDING':
      return 'pending';
    case 'REJECTED':
      return 'rejected';
    case 'NOT_READY_TO_QC':
      return 'not-ready-to-qc';
    default:
      return 'unknown';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Check semantic row counts before a Zod validator walks nested arrays. */
export function countJumiaHistoryRows(value: unknown): number | null {
  if (!Array.isArray(value) || value.length > JUMIA_HISTORY_MAX_ROWS)
    return null;
  let remaining = JUMIA_HISTORY_MAX_ROWS - value.length;
  for (const product of value) {
    if (
      !isRecord(product) ||
      !Array.isArray(product.variations) ||
      product.variations.length > remaining
    )
      return null;
    remaining -= product.variations.length;
    for (const variation of product.variations) {
      if (
        !isRecord(variation) ||
        !Array.isArray(variation.businessClients) ||
        variation.businessClients.length > remaining
      )
        return null;
      remaining -= variation.businessClients.length;
    }
  }
  return JUMIA_HISTORY_MAX_ROWS - remaining;
}

export function snapshotJumiaHistoryProducts(
  products: JumiaProduct[]
): JumiaHistoryProductSnapshot[] {
  return products.map((product) => ({
    id: product.id,
    shop: product.shop,
    variations: product.variations.map((variation) => ({
      id: variation.id,
      sellerSku: variation.sellerSku,
      businessClients: variation.businessClients.map((client) => ({
        code: client.code,
        countryCode: client.countryCode,
        status: client.status,
        visible: client.visible,
        qc: reportedQc(client.qc.status),
      })),
    })),
  }));
}

function addUnique(seen: Set<string>, identity: string) {
  if (seen.has(identity)) return false;
  seen.add(identity);
  return true;
}

export function inspectJumiaHistoryLifecycle(
  products: JumiaHistoryProductSnapshot[],
  scope?: JumiaHistoryLifecycleScope
):
  | { kind: 'invalid' | 'unmatched' }
  | { kind: 'matched'; listing: JumiaHistoryLifecycleListing } {
  const productIds = new Set<string>();
  const variationIds = new Set<string>();
  const shopSkus = new Set<string>();
  const invalid = { kind: 'invalid' } as const;
  let match: BusinessClient | undefined;

  for (const product of products) {
    // UUID case aliases are duplicates, but scope matches remain exact.
    if (!addUnique(productIds, product.id.toLowerCase())) return invalid;
    const sameProductAndShop =
      scope !== undefined &&
      product.id === scope.productId &&
      product.shop.id === scope.shopId;
    for (const variation of product.variations) {
      if (
        !JumiaHistoryExactTextSchema.safeParse(variation.sellerSku).success ||
        !addUnique(variationIds, variation.id.toLowerCase()) ||
        !addUnique(
          shopSkus,
          `${product.shop.id.toLowerCase()}:${variation.sellerSku}`
        )
      )
        return invalid;

      const sameVariation =
        sameProductAndShop &&
        variation.id === scope.variationId &&
        variation.sellerSku === scope.sellerSku;
      const clientCodes = new Set<string>();
      for (const client of variation.businessClients) {
        if (
          !JumiaHistoryExactTextSchema.safeParse(client.code).success ||
          !JumiaHistoryCountrySchema.safeParse(client.countryCode).success ||
          !addUnique(clientCodes, client.code)
        )
          return invalid;
        if (
          sameVariation &&
          client.code === scope.businessClientCode &&
          client.countryCode === scope.countryCode
        )
          match = client;
      }
    }
  }
  return match
    ? {
        kind: 'matched',
        listing: {
          product: 'found',
          clientListing: listingByStatus[match.status],
          qc: match.qc,
          visibility: match.visible ? 'visible' : 'not-visible',
        },
      }
    : { kind: 'unmatched' };
}

/**
 * Saved display only, from a complete bounded readback, not a last page in
 * isolation. Caller bounds raw bytes/nodes. No absence proof or write authority.
 */
export function projectJumiaHistoryLifecycle(
  response: unknown,
  expected: unknown
) {
  const scope = JumiaHistoryLifecycleScopeSchema.safeParse(expected);
  if (
    !scope.success ||
    !isRecord(response) ||
    response.isLastPage !== true ||
    response.nextToken !== null ||
    countJumiaHistoryRows(response.products) === null
  )
    return UNAVAILABLE;
  const page = JumiaProductsResponseSchema.safeParse(response);
  if (!page.success) return UNAVAILABLE;
  const result = inspectJumiaHistoryLifecycle(
    snapshotJumiaHistoryProducts(page.data.products),
    scope.data
  );
  return result.kind === 'matched'
    ? ({ kind: 'matched', evidence: EVIDENCE, ...result.listing } as const)
    : UNAVAILABLE;
}
