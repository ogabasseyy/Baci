import 'server-only';
import { createHash } from 'node:crypto';
import {
  type JumiaCreateCatalogWitness,
  MAX_CREATE_WITNESSES,
} from '@/schemas/jumia/create-settlement-work';

export function createSellerSkuHash(sellerSku: string): string {
  return createHash('sha256').update(sellerSku, 'utf8').digest('hex');
}

function key(witness: JumiaCreateCatalogWitness): string {
  return `${witness.productId}:${witness.variationId}:${witness.sellerSkuSha256}`;
}

export function mergeCreateCatalogWitnesses(
  prior: readonly JumiaCreateCatalogWitness[],
  page: readonly JumiaCreateCatalogWitness[]
): JumiaCreateCatalogWitness[] | null {
  const merged = new Map(prior.map((witness) => [key(witness), witness]));
  for (const witness of page) {
    merged.set(key(witness), witness);
    if (merged.size > MAX_CREATE_WITNESSES) return null;
  }
  return [...merged.values()];
}

/** An exact repeat in another scan is fine; an ID or SKU reassignment is
 * not. Only the match implicated by the contradictory identity is held. */
export function isWitnessedCreateMatch(
  witnesses: readonly JumiaCreateCatalogWitness[],
  match: JumiaCreateCatalogWitness
): boolean {
  let supported = false;
  for (const witness of witnesses) {
    const sameVariation = witness.variationId === match.variationId;
    const sameSku = witness.sellerSkuSha256 === match.sellerSkuSha256;
    if (!sameVariation && !sameSku) continue;
    if (!sameVariation || !sameSku || witness.productId !== match.productId)
      return false;
    supported = true;
  }
  return supported;
}
