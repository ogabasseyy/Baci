import 'server-only';

import { createHash } from 'node:crypto';
import type { JumiaBatchIntentProof } from '@/schemas/jumia/product-export-batch-intent';

const version = 'jumia-batch-intent-v1';

function compareExact(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Hashes validated, trusted selection evidence; this is not a grant. */
export function createJumiaBatchIntentDigest({
  scope,
  shopId,
  countryCode,
  selectionProductCount,
  selectionItemCount,
  intent,
}: Omit<JumiaBatchIntentProof, 'digest' | 'expiresAt'>): string {
  // Arrays are unordered collections of distinct identities. Sort copies by
  // exact keys, then encode fixed tuples without folding, trimming or coercing
  // identities. Expiry is enforced separately and is not selection content.
  const products = intent.productIds.toSorted(compareExact);
  const versions = intent.sourceVersions
    .toSorted((left, right) => compareExact(left.productId, right.productId))
    .map(({ productId, sourceVersion }) => [productId, sourceVersion]);
  const items = intent.items
    .toSorted(
      (left, right) =>
        compareExact(left.productId, right.productId) ||
        compareExact(left.variantId ?? '', right.variantId ?? '')
    )
    .map(
      ({ productId, variantId, parentSku, sellerSku, jumiaCategoryCode }) => [
        productId,
        variantId,
        parentSku,
        sellerSku,
        jumiaCategoryCode,
        {}, // The validated source-only mapping intent is always empty.
      ]
    );
  const bytes = JSON.stringify([
    version,
    scope,
    intent.merchantId,
    intent.selectionId,
    intent.integrationId,
    intent.sourceCategoryId,
    shopId,
    countryCode,
    intent.businessClientCode,
    selectionProductCount,
    selectionItemCount,
    products,
    versions,
    items,
  ]);
  return `${version}:${createHash('sha256').update(bytes, 'utf8').digest('hex')}`;
}
