import { describe, expect, it } from 'vitest';
import {
  JumiaHistoryExactTextSchema,
  JumiaHistoryLifecycleScopeSchema,
  JumiaHistoryProductSnapshotSchema,
} from './history-lifecycle';

const id = '10000000-0000-4000-8000-000000000001';
const scope = {
  shopId: id,
  productId: id,
  variationId: id,
  sellerSku: 'SKU-é',
  businessClientCode: 'TEST-NG',
  countryCode: 'NG',
};

describe('Jumia exact history schemas', () => {
  it('preserves the exact Seller SKU and client identity', () => {
    expect(JumiaHistoryLifecycleScopeSchema.parse(scope)).toEqual(scope);
  });

  it.each([
    { shopId: 'invalid' },
    { countryCode: 'ng' },
    { state: 'APPROVED' },
    { sellerSku: ' ' },
  ])('rejects unsupported scope %j', (patch) => {
    expect(
      JumiaHistoryLifecycleScopeSchema.safeParse({ ...scope, ...patch }).success
    ).toBe(false);
  });

  it('bounds exact text and refuses invalid Unicode', () => {
    expect(JumiaHistoryExactTextSchema.safeParse('x'.repeat(512)).success).toBe(
      true
    );
    for (const unsafe of ['x'.repeat(513), '\0', '\ud800'])
      expect(JumiaHistoryExactTextSchema.safeParse(unsafe).success).toBe(false);
  });

  it('accepts lean product snapshots but rejects raw provider fields', () => {
    const snapshot = { id, shop: { id }, variations: [] };
    expect(JumiaHistoryProductSnapshotSchema.safeParse(snapshot).success).toBe(
      true
    );
    expect(
      JumiaHistoryProductSnapshotSchema.safeParse({ ...snapshot, raw: {} })
        .success
    ).toBe(false);
  });
});
