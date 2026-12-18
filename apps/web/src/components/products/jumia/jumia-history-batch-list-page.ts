import { jumiaProductExportBatchWireSchema } from '@/schemas/jumia/product-export-batch-detail-wire';

type Batch = ReturnType<typeof jumiaProductExportBatchWireSchema.parse>;
type CursorRow = Pick<Batch, 'id' | 'createdAt'>;
type Position = { whole: number; microseconds: number; id: string };

export const JUMIA_BATCH_LIST_LIMIT = 25;
const MAX_CURSOR_LENGTH = 256;

export type JumiaHistoryBatchCursor = {
  cursor: string;
  lastBatch: CursorRow;
  priorIds: ReadonlySet<string>;
};

export type JumiaHistoryBatchPage = {
  batches: Batch[];
  next: JumiaHistoryBatchCursor | null;
};

function position(batch: CursorRow): Position | null {
  const parts = /^(.{19})(?:\.(\d{1,6}))?(Z|[+-](?:0\d|1[0-5]):[0-5]\d)$/.exec(
    batch.createdAt
  );
  if (!parts) return null;
  // Compare the whole second and the fraction separately: Date truncates
  // PostgreSQL microseconds, and epoch microseconds can exceed safe integers.
  const whole = Date.parse(`${parts[1]}${parts[3]}`);
  if (!Number.isFinite(whole)) return null;
  return {
    whole,
    microseconds: Number((parts[2] ?? '').padEnd(6, '0')),
    id: batch.id.toLowerCase(),
  };
}

function isOlder(row: Position, previous: Position) {
  if (row.whole !== previous.whole) return row.whole < previous.whole;
  if (row.microseconds !== previous.microseconds) {
    return row.microseconds < previous.microseconds;
  }
  return row.id < previous.id;
}

function matchesCursor(
  token: string,
  merchantId: string,
  lastBatch: CursorRow
) {
  if (token.length > MAX_CURSOR_LENGTH) return false;
  // The validated identifiers and timestamp are ASCII. Recreate only the
  // expected R2 position in the browser; never decode or trust arbitrary input.
  const wire = [
    1,
    'list',
    merchantId,
    lastBatch.createdAt,
    lastBatch.id.toLowerCase(),
  ];
  const expected = btoa(JSON.stringify(wire))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
  return token === expected;
}

export function parseJumiaHistoryBatchListPage(
  payload: unknown,
  merchantId: string,
  after: JumiaHistoryBatchCursor | null
): JumiaHistoryBatchPage | null {
  if (
    typeof payload !== 'object' ||
    payload === null ||
    !('batches' in payload) ||
    !('nextCursor' in payload) ||
    Object.keys(payload).length !== 2 ||
    !Array.isArray(payload.batches) ||
    payload.batches.length > JUMIA_BATCH_LIST_LIMIT
  )
    return null;

  const ids = new Set<string>();
  const batches: Batch[] = [];
  let previous = after ? position(after.lastBatch) : null;
  for (const raw of payload.batches) {
    const batch = jumiaProductExportBatchWireSchema.safeParse(raw);
    if (!batch.success) return null;
    const row = position(batch.data);
    if (
      !row ||
      ids.has(row.id) ||
      after?.priorIds.has(row.id) ||
      (previous && !isOlder(row, previous))
    ) {
      return null;
    }
    ids.add(row.id);
    previous = row;
    batches.push(batch.data);
  }
  const { nextCursor } = payload;
  if (nextCursor === null) return { batches, next: null };

  // R2 only issues a cursor when a full requested page has a lookahead row.
  const lastBatch = batches.at(-1);
  if (
    typeof nextCursor !== 'string' ||
    batches.length !== JUMIA_BATCH_LIST_LIMIT ||
    !lastBatch ||
    !matchesCursor(nextCursor, merchantId, lastBatch)
  )
    return null;
  const { createdAt, id } = lastBatch;
  return {
    batches,
    next: { cursor: nextCursor, lastBatch: { createdAt, id }, priorIds: ids },
  };
}
