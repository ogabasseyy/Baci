import 'server-only';
import type {
  JumiaCreateCheckpoint,
  JumiaCreateResultRow,
  JumiaCreateSettlementWork,
  JumiaCreateUnresolvedReason,
} from '@/schemas/jumia/create-settlement-work';

export function initialJumiaCreateCheckpoint(): JumiaCreateCheckpoint {
  return { stage: 'feed', revision: 0, spent: 0, issue: null };
}

export function unresolvedJumiaCreateItem(
  item: JumiaCreateSettlementWork['items'][number],
  reason: JumiaCreateUnresolvedReason,
  feedProductId: string | null = null
): Extract<JumiaCreateResultRow, { kind: 'unresolved' }> {
  return {
    kind: 'unresolved',
    itemId: item.itemId,
    sellerSku: item.sellerSku,
    reason,
    feedProductId,
  };
}
