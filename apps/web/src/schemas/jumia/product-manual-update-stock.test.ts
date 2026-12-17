import { describe, expect, it } from 'vitest';
import { jumiaProductManualUpdateStockSchema } from './product-manual-update-stock';

const stock = {
  integrationId: 'abc00000-0000-4000-8000-000000000001',
  mappingId: 'def00000-0000-4000-8000-000000000002',
  idempotencyKey: 'Manual:Ab-123',
};

describe('manual Jumia stock intent', () => {
  it('requires one integration and one mapping, normalizes UUIDs, and keeps the opaque key unchanged', () => {
    expect(
      jumiaProductManualUpdateStockSchema.parse({
        integrationId: 'ABC00000-0000-4000-8000-000000000001',
        mappingId: 'DEF00000-0000-4000-8000-000000000002',
        idempotencyKey: 'Manual:Ab-123',
      })
    ).toEqual(stock);
  });

  it.each([
    null,
    [stock],
    { integrationId: stock.integrationId },
    { ...stock, integrationId: 'not-a-uuid' },
    { ...stock, mappingId: 'not-a-uuid' },
    { ...stock, mappingId: [stock.mappingId] },
    { ...stock, mappingIds: [stock.mappingId] },
    { ...stock, mappingId: ` ${stock.mappingId}` },
    { ...stock, idempotencyKey: undefined },
  ])('rejects invalid single-listing identity %j', (input) => {
    expect(jumiaProductManualUpdateStockSchema.safeParse(input).success).toBe(
      false
    );
  });

  it.each([
    { operation: 'stock' },
    { operation: 'price' },
    { quantity: 0 },
    { stock: 0 },
    { price: 1 },
    { merchantId: stock.mappingId },
    { businessClientCode: 'NG' },
    { approved: true },
    { qcStatus: 'APPROVED' },
    { unexpected: null },
  ])('rejects each field outside the stock intent %j', (extra) => {
    expect(
      jumiaProductManualUpdateStockSchema.safeParse({ ...stock, ...extra })
        .success
    ).toBe(false);
  });

  it.each([
    'A2345678',
    'A'.repeat(200),
    '🟢'.repeat(200),
    'Action Key',
  ])('accepts a valid R2-bounded action key without rewriting it: %j', (key) => {
    expect(
      jumiaProductManualUpdateStockSchema.parse({
        ...stock,
        idempotencyKey: key,
      }).idempotencyKey
    ).toBe(key);
  });

  it.each([
    '',
    '1234567',
    'A'.repeat(201),
    '🟢'.repeat(7),
    '🟢'.repeat(201),
    ' PaddedKey',
    'PaddedKey ',
    'Key\0WithNul',
    'Key\uD800WithLoneSurrogate',
    12345678,
  ])('rejects an invalid or non-storable action key %j', (key) => {
    expect(
      jumiaProductManualUpdateStockSchema.safeParse({
        ...stock,
        idempotencyKey: key,
      }).success
    ).toBe(false);
  });
});
