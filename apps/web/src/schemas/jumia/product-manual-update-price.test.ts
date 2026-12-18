import { describe, expect, it } from 'vitest';
import { jumiaProductManualUpdatePriceSchema } from './product-manual-update-price';

const identity = {
  integrationId: 'abc00000-0000-4000-8000-000000000001',
  mappingId: 'def00000-0000-4000-8000-000000000002',
  idempotencyKey: 'Manual:Ab-123',
};
const price = { ...identity, operation: 'price' };

describe('manual Jumia price intent', () => {
  it('requires the literal price operation with one exact listing and an action key', () => {
    expect(jumiaProductManualUpdatePriceSchema.parse(price)).toEqual({
      integrationId: 'abc00000-0000-4000-8000-000000000001',
      mappingId: 'def00000-0000-4000-8000-000000000002',
      idempotencyKey: 'Manual:Ab-123',
      operation: 'price',
    });
  });

  it.each([
    identity,
    [price],
    { ...price, mappingId: undefined },
    { ...price, idempotencyKey: 'short' },
    { ...price, operation: 'stock' },
    { ...price, operation: 'status', status: 'ACTIVE' },
    { ...price, operation: 'PRICE' },
  ])('rejects a missing identity, wrong operation, or array %j', (input) => {
    expect(jumiaProductManualUpdatePriceSchema.safeParse(input).success).toBe(
      false
    );
  });

  it.each([
    { price: 100 },
    { quantity: 0 },
    { mappingIds: [identity.mappingId] },
    { status: 'ACTIVE' },
    { qcStatus: 'APPROVED' },
    { approvedExportBatchItemId: identity.mappingId },
    { destinationEligible: true },
    { unexpected: null },
  ])('rejects each field outside the price intent %j', (extra) => {
    expect(
      jumiaProductManualUpdatePriceSchema.safeParse({ ...price, ...extra })
        .success
    ).toBe(false);
  });
});
