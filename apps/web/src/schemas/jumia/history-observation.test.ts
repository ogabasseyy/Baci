import { describe, expect, it } from 'vitest';
import { JumiaHistoryObservationProgressSchema } from './history-observation';

const id = '10000000-0000-4000-8000-000000000001';
const checkpoint = {
  version: 1,
  startedAt: 1,
  knownCreatedProduct: false,
  cursor: 'page-2',
  tokens: ['page-2'],
  bytes: 1_048_575,
  products: [],
  scope: {
    shopId: id,
    productId: id,
    variationId: id,
    sellerSku: 'SKU',
    businessClientCode: 'TEST-NG',
    countryCode: 'NG',
  },
};

describe('Jumia history checkpoint wire', () => {
  it('accepts the greatest resumable byte and page counts', () => {
    expect(
      JumiaHistoryObservationProgressSchema.safeParse({
        ...checkpoint,
        tokens: Array(19).fill('page'),
      }).success
    ).toBe(true);
  });

  it.each([
    { bytes: 1_048_576 },
    { tokens: [] },
    { tokens: Array(20).fill('page') },
    { startedAt: 0 },
    { cursor: '' },
    { products: [{}] },
    { version: 2 },
    { credential: 'not-storable' },
  ])('rejects an invalid checkpoint field %j', (patch) => {
    expect(
      JumiaHistoryObservationProgressSchema.safeParse({
        ...checkpoint,
        ...patch,
      }).success
    ).toBe(false);
  });
});
