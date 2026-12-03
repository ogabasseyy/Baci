import { describe, expect, it } from 'vitest';
import {
  encodeJumiaProductExportBatchCursor,
  jumiaProductExportBatchCancelBodySchema,
  jumiaProductExportBatchCursorSchema,
  jumiaProductExportBatchDetailQuerySchema,
  jumiaProductExportBatchListQuerySchema,
  jumiaProductExportBatchParamsSchema,
} from './product-export-batch-control';

const merchantId = 'a0000000-0000-4000-8000-000000000001';
const otherMerchantId = 'a0000000-0000-4000-8000-000000000002';
const batchId = 'a0000000-0000-4000-8000-000000000003';
const otherBatchId = 'a0000000-0000-4000-8000-000000000004';
const id = 'a0000000-0000-4000-8000-000000000005';
const createdAt = '2026-12-02T20:49:22.123456+00:00';
const listScope = { kind: 'list', merchantId } as const;
const itemScope = { kind: 'item', merchantId, batchId } as const;
const feedScope = { kind: 'feed', merchantId, batchId } as const;
const detailSchema = () => jumiaProductExportBatchDetailQuerySchema(batchId);

function query(tail = '') {
  return new URLSearchParams(`merchantId=${merchantId}${tail}`);
}

function wire(value: unknown) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

describe('cached export batch query validation', () => {
  it('requires a merchant and defaults the limit to 25', () => {
    expect(jumiaProductExportBatchListQuerySchema.parse(query())).toEqual({
      merchantId,
      limit: 25,
    });
    expect(detailSchema().parse(query())).toEqual({
      merchantId,
      limit: 25,
      section: 'items',
    });
    for (const schema of [
      jumiaProductExportBatchListQuerySchema,
      detailSchema(),
    ]) {
      expect(schema.safeParse(new URLSearchParams()).success).toBe(false);
      expect(
        schema.safeParse(new URLSearchParams('merchantId=not-a-uuid')).success
      ).toBe(false);
    }
  });

  it.each([
    ['1', 1],
    ['50', 50],
  ])('accepts decimal limit %s', (raw, limit) => {
    expect(
      jumiaProductExportBatchListQuerySchema.parse(query(`&limit=${raw}`))
    ).toEqual({ merchantId, limit });
    expect(detailSchema().parse(query(`&limit=${raw}`))).toEqual({
      merchantId,
      limit,
      section: 'items',
    });
  });

  it.each([
    '',
    '0',
    '51',
    '01',
    '-2',
    '+2',
    '2 ',
    '2.0',
    '1e1',
    '0x10',
  ])('rejects invalid decimal limit %j', (raw) => {
    const input = query(`&limit=${encodeURIComponent(raw)}`);
    expect(
      jumiaProductExportBatchListQuerySchema.safeParse(input).success
    ).toBe(false);
    expect(detailSchema().safeParse(input).success).toBe(false);
  });

  it.each([
    `&merchantId=${merchantId}`,
    '&limit=1&limit=1',
  ])('rejects duplicate common query field %s', (tail) => {
    expect(
      jumiaProductExportBatchListQuerySchema.safeParse(query(tail)).success
    ).toBe(false);
    expect(detailSchema().safeParse(query(tail)).success).toBe(false);
  });

  it('rejects duplicate list cursors even when both tokens are valid', () => {
    const cursor = wire([1, 'list', merchantId, createdAt, id]);
    expect(
      jumiaProductExportBatchListQuerySchema.safeParse(
        query(`&cursor=${cursor}&cursor=${cursor}`)
      ).success
    ).toBe(false);
  });

  it.each([
    '&limt=2',
    `&integrationId=${otherMerchantId}`,
  ])('rejects unrecognized query fields %s rather than silently ignoring them', (tail) => {
    expect(
      jumiaProductExportBatchListQuerySchema.safeParse(query(tail)).success
    ).toBe(false);
    expect(detailSchema().safeParse(query(tail)).success).toBe(false);
  });

  it('rejects a detail-only section parameter on the list query', () => {
    expect(
      jumiaProductExportBatchListQuerySchema.safeParse(query('&section=feeds'))
        .success
    ).toBe(false);
  });

  it('returns the list keyset for the explicitly selected merchant only', () => {
    const cursor = wire([1, 'list', merchantId, createdAt, id]);
    expect(
      jumiaProductExportBatchListQuerySchema.parse(query(`&cursor=${cursor}`))
    ).toEqual({ merchantId, limit: 25, cursor: { createdAt, id } });
    expect(
      jumiaProductExportBatchListQuerySchema.safeParse(
        new URLSearchParams({ merchantId: otherMerchantId, cursor })
      ).success
    ).toBe(false);
  });
});

describe('cached export batch detail query validation', () => {
  it.each([
    ['items', 'item'],
    ['feeds', 'feed'],
  ])('decodes a cursor for the selected %s stream', (section, kind) => {
    const cursor = wire([1, kind, merchantId, batchId, createdAt, id]);
    expect(
      detailSchema().parse(query(`&section=${section}&cursor=${cursor}`))
    ).toEqual({ merchantId, limit: 25, section, cursor: { createdAt, id } });
  });

  it.each([
    ['unknown section', '&section=both'],
    ['duplicate section', '&section=items&section=items'],
    ['malformed cursor', '&cursor=bad'],
    [
      'duplicate valid cursor',
      (() => {
        const cursor = wire([1, 'item', merchantId, batchId, createdAt, id]);
        return `&cursor=${cursor}&cursor=${cursor}`;
      })(),
    ],
    [
      'wrong stream',
      `&cursor=${wire([1, 'feed', merchantId, batchId, createdAt, id])}`,
    ],
    [
      'wrong merchant',
      `&cursor=${wire([1, 'item', otherMerchantId, batchId, createdAt, id])}`,
    ],
    [
      'wrong batch',
      `&cursor=${wire([1, 'item', merchantId, otherBatchId, createdAt, id])}`,
    ],
  ])('rejects detail query with %s', (_, tail) => {
    expect(detailSchema().safeParse(query(tail)).success).toBe(false);
  });
});

describe('export batch keyset cursor validation', () => {
  it.each([
    '+15:59',
    '-15:59',
  ])('preserves a PostgreSQL-compatible offset of %s and the exact microseconds', (offset) => {
    const timestamp = `2026-12-02T20:49:22.123456${offset}`;
    const listCursor = wire([1, 'list', merchantId, timestamp, id]);
    const itemCursor = wire([1, 'item', merchantId, batchId, timestamp, id]);
    expect(
      jumiaProductExportBatchListQuerySchema.parse(
        query(`&cursor=${listCursor}`)
      ).cursor
    ).toEqual({ createdAt: timestamp, id });
    expect(detailSchema().parse(query(`&cursor=${itemCursor}`)).cursor).toEqual(
      { createdAt: timestamp, id }
    );
  });

  it.each([
    '+16:00',
    '-16:00',
  ])('rejects an offset of %s before it can reach PostgreSQL', (offset) => {
    const timestamp = `2026-12-02T20:49:22.123456${offset}`;
    const listCursor = wire([1, 'list', merchantId, timestamp, id]);
    const feedCursor = wire([1, 'feed', merchantId, batchId, timestamp, id]);
    expect(
      jumiaProductExportBatchListQuerySchema.safeParse(
        query(`&cursor=${listCursor}`)
      ).success
    ).toBe(false);
    expect(
      detailSchema().safeParse(query(`&section=feeds&cursor=${feedCursor}`))
        .success
    ).toBe(false);
  });

  it('encodes deterministic, lossless positions for list, item and feed scopes', () => {
    const position = { createdAt, id };
    expect(encodeJumiaProductExportBatchCursor(listScope, position)).toBe(
      wire([1, 'list', merchantId, createdAt, id])
    );
    expect(encodeJumiaProductExportBatchCursor(itemScope, position)).toBe(
      wire([1, 'item', merchantId, batchId, createdAt, id])
    );
    expect(encodeJumiaProductExportBatchCursor(feedScope, position)).toBe(
      wire([1, 'feed', merchantId, batchId, createdAt, id])
    );
    expect(
      jumiaProductExportBatchCursorSchema(itemScope).parse(
        wire([1, 'item', merchantId, batchId, createdAt, id])
      )
    ).toEqual(position);
    expect(
      jumiaProductExportBatchCursorSchema(feedScope).parse(
        wire([1, 'feed', merchantId, batchId, createdAt, id])
      )
    ).toEqual(position);
  });

  it.each([
    ['feed', [1, 'feed', merchantId, batchId, createdAt, id]],
    ['merchant', [1, 'item', otherMerchantId, batchId, createdAt, id]],
    ['batch', [1, 'item', merchantId, otherBatchId, createdAt, id]],
    ['list', [1, 'list', merchantId, createdAt, id]],
  ])('rejects an item cursor from a different %s scope', (_, fields) => {
    expect(
      jumiaProductExportBatchCursorSchema(itemScope).safeParse(wire(fields))
        .success
    ).toBe(false);
  });

  it.each([
    '',
    'a'.repeat(300),
    'not-a-token',
    'bm90IGpzb24',
    `${wire([1, 'list', merchantId, createdAt, id])}=`,
    Buffer.from(
      ` ${JSON.stringify([1, 'list', merchantId, createdAt, id])}`
    ).toString('base64url'),
    wire([2, 'list', merchantId, createdAt, id]),
    wire([1, 'list', merchantId, '2026-02-30T20:49:22Z', id]),
    wire([1, 'list', merchantId, '2026-12-02T20:49:22', id]),
    wire([1, 'list', merchantId, '2026-12-02T20:49:22.1234567Z', id]),
    wire([1, 'list', merchantId, createdAt, 'not-a-uuid']),
    wire([1, 'list', merchantId, createdAt, id, { extra: true }]),
  ])('rejects malformed cursor %j', (token) => {
    expect(
      jumiaProductExportBatchListQuerySchema.safeParse(
        query(`&cursor=${encodeURIComponent(token)}`)
      ).success
    ).toBe(false);
  });
});

describe('export batch cancellation validation', () => {
  it('validates the batch UUID independently of the body', () => {
    expect(jumiaProductExportBatchParamsSchema.parse({ batchId })).toEqual({
      batchId,
    });
    expect(
      jumiaProductExportBatchParamsSchema.safeParse({ batchId: 'not-a-uuid' })
        .success
    ).toBe(false);
  });

  it('only accepts an explicit merchant UUID in the body', () => {
    expect(
      jumiaProductExportBatchCancelBodySchema.parse({ merchantId })
    ).toEqual({ merchantId });
    for (const body of [
      null,
      {},
      { merchantId: 'not-a-uuid' },
      { merchantId, itemIds: [id] },
      { merchantId, batchId },
      { merchantId, attemptEvidence: true },
    ]) {
      expect(
        jumiaProductExportBatchCancelBodySchema.safeParse(body).success
      ).toBe(false);
    }
  });
});
