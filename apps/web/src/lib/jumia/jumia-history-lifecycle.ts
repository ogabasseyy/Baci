import { z } from 'zod';
import type { JumiaProduct, JumiaVariation } from '@/schemas/jumia/catalog';
import {
  JumiaProductSchema,
  JumiaProductsResponseSchema,
  JumiaVariationSchema,
} from '@/schemas/jumia/catalog';

const MAX_CATALOG_IDENTITY_ROWS = 1_000;
const MAX_IDENTITY_LENGTH = 512;
const EVIDENCE = 'Saved, unverified';
const UNAVAILABLE = Object.freeze({
  kind: 'unavailable',
  evidence: EVIDENCE,
} as const);

function validExactIdentity(value: string) {
  return (
    value.length <= MAX_IDENTITY_LENGTH &&
    value.isWellFormed() &&
    value.trim().length > 0 &&
    !value.includes('\0')
  );
}

function validCountryCode(value: string) {
  return value.length === 2 && /^[A-Z]{2}$/.test(value);
}

const exactIdentity = z.string().refine(validExactIdentity);
const scopeSchema = z.strictObject({
  productId: JumiaProductSchema.shape.id,
  shopId: JumiaProductSchema.shape.shop.shape.id,
  variationId: JumiaVariationSchema.shape.id,
  sellerSku: exactIdentity,
  businessClientCode: exactIdentity,
  countryCode: z.string().refine(validCountryCode),
});

type Scope = z.output<typeof scopeSchema>;
type BusinessClient = JumiaVariation['businessClients'][number];

const listingByStatus = {
  ACTIVE: 'active',
  INACTIVE: 'inactive',
  DELETED: 'deleted',
} as const satisfies Record<BusinessClient['status'], string>;

function reportedQc(status: string) {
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

function withinRowBudget(
  value: unknown,
  remaining: number
): value is unknown[] {
  return Array.isArray(value) && value.length <= remaining;
}

function isBoundedTerminalReadback(response: unknown) {
  // Check semantic row counts before the full catalog validator walks them.
  if (
    !isRecord(response) ||
    response.isLastPage !== true ||
    response.nextToken !== null ||
    !withinRowBudget(response.products, MAX_CATALOG_IDENTITY_ROWS)
  ) {
    return false;
  }
  let remaining = MAX_CATALOG_IDENTITY_ROWS - response.products.length;
  for (const product of response.products) {
    if (!isRecord(product) || !withinRowBudget(product.variations, remaining))
      return false;
    remaining -= product.variations.length;
    for (const variation of product.variations) {
      if (
        !isRecord(variation) ||
        !withinRowBudget(variation.businessClients, remaining)
      )
        return false;
      remaining -= variation.businessClients.length;
    }
  }
  return true;
}

function addUnique(seen: Set<string>, identity: string) {
  if (seen.has(identity)) return false;
  seen.add(identity);
  return true;
}

function exactBusinessClient(products: JumiaProduct[], scope: Scope) {
  const productIds = new Set<string>();
  const variationIds = new Set<string>();
  const shopSkus = new Set<string>();
  let match: BusinessClient | undefined;

  for (const product of products) {
    // UUID case aliases are duplicates, but scope matches remain exact.
    if (!addUnique(productIds, product.id.toLowerCase())) return;
    const sameProductAndShop =
      product.id === scope.productId && product.shop.id === scope.shopId;
    for (const variation of product.variations) {
      if (
        !validExactIdentity(variation.sellerSku) ||
        !addUnique(variationIds, variation.id.toLowerCase()) ||
        !addUnique(
          shopSkus,
          `${product.shop.id.toLowerCase()}:${variation.sellerSku}`
        )
      )
        return;

      const sameVariation =
        sameProductAndShop &&
        variation.id === scope.variationId &&
        variation.sellerSku === scope.sellerSku;
      const clientCodes = new Set<string>();
      for (const client of variation.businessClients) {
        if (
          !validExactIdentity(client.code) ||
          !validCountryCode(client.countryCode) ||
          !addUnique(clientCodes, client.code)
        )
          return;
        if (
          sameVariation &&
          client.code === scope.businessClientCode &&
          client.countryCode === scope.countryCode
        ) {
          match = client;
        }
      }
    }
  }
  return match;
}

/**
 * Display only, from a complete bounded readback, not a last page in isolation.
 * The caller binds trusted scope and caps decoded bytes and nodes (including
 * passthrough fields). No lookups, absence proof or write authority.
 */
export function projectJumiaHistoryLifecycle(
  response: unknown,
  expected: unknown
) {
  const scope = scopeSchema.safeParse(expected);
  if (!scope.success || !isBoundedTerminalReadback(response))
    return UNAVAILABLE;
  const page = JumiaProductsResponseSchema.safeParse(response);
  if (!page.success) return UNAVAILABLE;
  const client = exactBusinessClient(page.data.products, scope.data);
  if (!client) return UNAVAILABLE;

  return {
    kind: 'matched',
    evidence: EVIDENCE,
    product: 'found',
    clientListing: listingByStatus[client.status],
    qc: reportedQc(client.qc.status),
    visibility: client.visible ? 'visible' : 'not-visible',
  } as const;
}
