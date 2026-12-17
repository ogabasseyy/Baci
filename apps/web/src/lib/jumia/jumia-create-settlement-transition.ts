import 'server-only';
import {
  type JumiaCreateUnresolvedReason as Issue,
  type JumiaCreateCatalogWitness,
  type JumiaCreateCheckpoint,
  type JumiaCreateResultRow,
  MAX_CREATE_CATALOG_READS,
  MAX_CREATE_FEED_READS,
  type JumiaCreateEvaluatedRow as Row,
  type JumiaCreateSettlementWork as Work,
} from '@/schemas/jumia/create-settlement-work';
import type {
  JumiaCreateSettlementEvidence,
  JumiaCreateSettlementReading,
} from './jumia-create-settlement';
import { evaluateCreateCatalogPage } from './jumia-create-settlement-catalog';
import { evaluateOriginalCreateFeed } from './jumia-create-settlement-evidence';
import { unresolvedJumiaCreateItem as unresolved } from './jumia-create-settlement-state';
import {
  createSellerSkuHash,
  isWitnessedCreateMatch,
  mergeCreateCatalogWitnesses,
} from './jumia-create-settlement-witnesses';

type Decision = {
  checkpoint: JumiaCreateCheckpoint;
  evidence?: JumiaCreateSettlementEvidence;
};

function accumulate(map: Map<string, Set<string>>, from: string, to: string) {
  let values = map.get(from);
  if (!values) {
    values = new Set();
    map.set(from, values);
  }
  values.add(to);
}

/** A provider variation cannot identify two local SKUs, and families cannot
 * cross product IDs. Never expose tentative candidates as created outcomes. */
function finalizedRows(
  work: Work,
  rows: Row[],
  witnesses: readonly JumiaCreateCatalogWitness[]
): JumiaCreateResultRow[] {
  const families = new Map(
    work.items.map(({ itemId, parentSku }) => [itemId, parentSku])
  );
  const productFamilies = new Map<string, Set<string>>();
  const familyProducts = new Map<string, Set<string>>();
  const variationSkus = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.kind === 'rejected') continue;
    const family = families.get(row.itemId);
    const productId =
      row.kind === 'matched' ? row.productId : row.feedProductId;
    if (family && productId) {
      accumulate(productFamilies, productId, family);
      accumulate(familyProducts, family, productId);
    }
    if (row.kind === 'matched')
      accumulate(variationSkus, row.variationId, row.sellerSku);
  }
  return rows.map((row): JumiaCreateResultRow => {
    if (row.kind === 'rejected' || row.kind === 'unresolved') return row;
    const { itemId, sellerSku, feedProductId } = row;
    if (
      row.kind !== 'matched' ||
      productFamilies.get(row.productId)?.size !== 1 ||
      familyProducts.get(families.get(itemId) ?? '')?.size !== 1 ||
      variationSkus.get(row.variationId)?.size !== 1 ||
      !isWitnessedCreateMatch(witnesses, {
        productId: row.productId,
        variationId: row.variationId,
        sellerSkuSha256: createSellerSkuHash(sellerSku),
      })
    )
      return {
        kind: 'unresolved',
        itemId,
        sellerSku,
        feedProductId,
        reason: 'catalog-conflict',
      };
    const { productId, variationId } = row;
    return { kind: 'created', itemId, sellerSku, productId, variationId };
  });
}

function advance(work: Work, rows: Row[]): JumiaCreateCheckpoint {
  const revision = work.checkpoint.revision + 1;
  const witnesses =
    work.checkpoint.stage === 'catalog' ? work.checkpoint.witnesses : [];
  return rows.some((row) => row.kind === 'pending')
    ? {
        stage: 'catalog',
        revision,
        spent: 0,
        candidate: null,
        tokens: [],
        seenProductIds: [],
        seenVariationIds: [],
        witnesses,
        rows,
      }
    : {
        stage: 'finished',
        revision,
        rows: finalizedRows(work, rows, witnesses),
      };
}

function finishFeed(work: Work, reason: Issue): Decision {
  return {
    checkpoint: advance(
      work,
      work.items.map((item) => unresolved(item, reason))
    ),
  };
}

/** Without a reading, the current item stays unresolved. Previously observed
 * and durably matched siblings can still settle when this was the last item. */
export function decideCreateSettlement(
  work: Work,
  reading?: JumiaCreateSettlementReading
): Decision | null {
  const checkpoint = work.checkpoint;
  const revision = checkpoint.revision + 1;
  if (checkpoint.stage === 'finished') return null;
  if (checkpoint.stage === 'feed') {
    if (!reading) return finishFeed(work, checkpoint.issue ?? 'read-budget');
    const result = evaluateOriginalCreateFeed(work, reading);
    if (result.kind === 'covered')
      return {
        checkpoint: advance(work, result.rows),
        evidence: result.evidence,
      };
    return checkpoint.spent >= MAX_CREATE_FEED_READS
      ? finishFeed(work, result.reason)
      : { checkpoint: { ...checkpoint, revision, issue: result.reason } };
  }

  const index = checkpoint.rows.findIndex((row) => row.kind === 'pending');
  const item = work.items[index];
  const row = checkpoint.rows[index];
  if (!item || row?.kind !== 'pending') return null;
  const hold = (
    reason: Issue,
    evidence?: JumiaCreateSettlementEvidence,
    witnessed = work
  ) => ({
    checkpoint: advance(
      witnessed,
      checkpoint.rows.map((other, position) =>
        position === index ? unresolved(item, reason, row.feedProductId) : other
      )
    ),
    evidence,
  });
  if (!reading) return hold('read-budget');

  const result = evaluateCreateCatalogPage(
    work,
    checkpoint,
    item,
    row.feedProductId,
    reading
  );
  const canRead = checkpoint.spent < MAX_CREATE_CATALOG_READS;
  if (result.kind === 'hold') {
    // Transient non-200 responses may be retried with the same exact cursor.
    // Malformed, conflicting or truncated evidence stops this SKU.
    return result.reason === 'catalog-unavailable' && canRead
      ? { checkpoint: { ...checkpoint, revision } }
      : hold(result.reason);
  }
  const witnesses = mergeCreateCatalogWitnesses(
    checkpoint.witnesses,
    result.evidence.witnesses
  );
  if (!witnesses) {
    return {
      checkpoint: {
        stage: 'finished',
        revision,
        rows: checkpoint.rows.map((other, position) =>
          other.kind === 'pending' || other.kind === 'matched'
            ? unresolved(
                work.items[position],
                'catalog-incomplete',
                other.feedProductId
              )
            : other
        ),
      },
      evidence: result.evidence,
    };
  }
  const witnessed = { ...work, checkpoint: { ...checkpoint, witnesses } };
  if (result.kind === 'held-census')
    return hold(result.evidence.reason, result.evidence, witnessed);
  if (result.kind === 'continue') {
    return canRead
      ? {
          checkpoint: {
            ...checkpoint,
            revision,
            witnesses,
            candidate: result.candidate,
            tokens: [...checkpoint.tokens, result.token],
            seenProductIds: [
              ...checkpoint.seenProductIds,
              ...result.evidence.productIds,
            ],
            seenVariationIds: [
              ...checkpoint.seenVariationIds,
              ...result.evidence.variationIds,
            ],
          },
          evidence: result.evidence,
        }
      : hold('catalog-incomplete', result.evidence, witnessed);
  }
  if (result.kind === 'not-found') {
    // Creation can become visible after the feed finishes. Allow another
    // complete scan, starting at its first page, within the same read budget.
    return canRead
      ? {
          checkpoint: {
            ...checkpoint,
            revision,
            witnesses,
            candidate: null,
            tokens: [],
            seenProductIds: [],
            seenVariationIds: [],
          },
          evidence: result.evidence,
        }
      : hold('not-found', result.evidence, witnessed);
  }
  return {
    checkpoint: advance(
      witnessed,
      checkpoint.rows.map((other, position) =>
        position === index
          ? { ...row, ...result.candidate, kind: 'matched' }
          : other
      )
    ),
    evidence: result.evidence,
  };
}
