import { describe, expect, it } from 'vitest';
import { retrievedProduct } from '@/schemas/jumia/catalog-products.test-fixtures';
import {
  exactManualPrice,
  isFreshManualRead,
  isSuccessfulManualPriceReceipt,
} from './manual-price-evidence';

const variation = retrievedProduct.variations[0];
const client = variation.businessClients[0];
const listing = {
  productId: retrievedProduct.id,
  shopId: retrievedProduct.shop.id,
  parentSku: retrievedProduct.parentSku,
  variationId: variation.id,
  sellerSku: variation.sellerSku,
  variation: variation.variation,
  businessClientCode: client.code,
  countryCode: 'NG',
} as const;
const globalPrice = { currency: 'USD', value: 30 };
const product = {
  ...retrievedProduct,
  variations: [
    {
      ...variation,
      globalPrice,
      businessClients: [
        {
          ...client,
          countryCode: 'NG',
          status: 'ACTIVE',
          qc: { ...client.qc, status: 'APPROVED' },
          price: { localCurrency: 'NGN', localValue: 1000 },
        },
      ],
    },
  ],
};
const catalog = { products: [product], isLastPage: true, nextToken: null };
const feedId = '50000000-0000-4000-8000-000000000003';
const member = {
  status: 'COMPLETED',
  sellerSKU: listing.sellerSku,
  productSid: listing.productId,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};
const feed = {
  feedSid: feedId,
  feedType: 'PRICE_UPDATE',
  feedSource: 'SYNTHETIC',
  status: 'COMPLETED',
  total: 1,
  completed: 1,
  failed: 0,
  feedItems: [member],
  createdBy: { sid: feedId, name: 'Synthetic', email: 'test@example.test' },
};
const asRead = (body: unknown) => ({
  requestCursor: null,
  observedAt: Date.now(),
  body,
});

describe('manual price evidence', () => {
  it('matches one simple exact price and rejects cached or ambiguous evidence', () => {
    expect(exactManualPrice(listing, asRead(catalog))).toEqual({
      globalPrice,
      localValue: 1000,
    });
    expect(
      isFreshManualRead({ ...asRead(catalog), observedAt: Date.now() - 15000 })
    ).toBe(false);
    expect(
      exactManualPrice(listing, asRead({ ...catalog, data: {} }))
    ).toBeNull();
    expect(
      exactManualPrice(listing, asRead({ ...catalog, nextToken: 'one-more' }))
    ).toBeNull();
    expect(
      exactManualPrice(
        listing,
        asRead({
          ...catalog,
          products: [
            {
              ...product,
              variations: [
                {
                  ...product.variations[0],
                  globalPrice: { currency: '', value: 30 },
                },
              ],
            },
          ],
        })
      )
    ).toBeNull();
  });

  it('requires one matching terminal success and rejects error envelopes and other outcomes', () => {
    expect(isSuccessfulManualPriceReceipt(feedId, listing, feed)).toBe(true);
    for (const body of [
      { ...feed, code: 'ERROR' },
      { ...feed, feedType: 'STOCK_UPDATE' },
      { ...feed, failed: 1 },
      { ...feed, status: 'FAILED', completed: 0, failed: 1 },
      { ...feed, feedItems: [{ ...member, productSid: undefined }] },
      { ...feed, feedItems: [{ ...member, sellerSKU: 'other' }] },
      { ...feed, feedItems: [member, member] },
    ]) {
      expect(isSuccessfulManualPriceReceipt(feedId, listing, body)).toBe(false);
    }
  });
});
