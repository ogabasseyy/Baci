import { retrievedProduct } from '@/schemas/jumia/catalog-products.test-fixtures';
import { id } from './jumia-create-prepare.test-fixtures';
import type { JumiaCreateSettlementWork } from './jumia-create-settlement';
import { feed } from './jumia-create-settlement.test-fixtures';

export function syntheticReadback(
  url: string,
  work: JumiaCreateSettlementWork
) {
  const { items, feedId, scope } = work;
  if (url.endsWith(`/feeds/${feedId}`)) {
    return feed(
      items.map(() => 'COMPLETED'),
      {
        feedSid: feedId,
        feedItems: items.map(({ sellerSku }) => ({
          sellerSKU: sellerSku,
          status: 'COMPLETED',
          createdAt: '2026-12-17T12:00:00Z',
          updatedAt: '2026-12-17T12:00:00Z',
        })),
      }
    ).body;
  }
  const query = new URL(url);
  const index = items.findIndex(
    (item) => item.sellerSku === query.searchParams.get('sellerSku')
  );
  if (
    index < 0 ||
    query.pathname !== '/catalog/products' ||
    query.searchParams.get('shopId') !== scope.shopId
  )
    throw new Error('Unexpected synthetic lookup');
  const { sellerSku, parentSku, variation } = items[index];
  const original = retrievedProduct.variations[0];
  const product = {
    ...retrievedProduct,
    id: id(150 + index),
    parentSku,
    shop: { id: scope.shopId },
    variations: [
      {
        ...original,
        id: id(160 + index),
        sellerSku,
        variation,
        businessClients: [
          {
            ...original.businessClients[0],
            code: scope.businessClientCode,
            status: 'ACTIVE',
          },
        ],
      },
    ],
  };
  return { products: [product], nextToken: null, isLastPage: true };
}
