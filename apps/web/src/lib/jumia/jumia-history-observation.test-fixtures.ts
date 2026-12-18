import { retrievedProduct } from '@/schemas/jumia/catalog-products.test-fixtures';
import type {
  JumiaHistoryGetPermit,
  JumiaHistoryPageReader,
} from './jumia-history-observation';

export const [variation] = retrievedProduct.variations;
export const [client] = variation.businessClients;
export const expected = {
  shopId: retrievedProduct.shop.id,
  productId: retrievedProduct.id,
  variationId: variation.id,
  sellerSku: variation.sellerSku,
  businessClientCode: client.code,
  countryCode: client.countryCode,
};

export function listing(
  status = 'ACTIVE',
  visible = true,
  qc = 'APPROVED',
  code = client.code
) {
  return {
    ...retrievedProduct,
    variations: [
      {
        ...variation,
        businessClients: [
          {
            ...client,
            code,
            status,
            visible,
            qc: { ...client.qc, status: qc },
          },
        ],
      },
    ],
  };
}

export function page(
  products: unknown[] = [],
  nextToken: string | null = null
) {
  return { products, isLastPage: nextToken === null, nextToken };
}

export function result(body: unknown, permit?: JumiaHistoryGetPermit | null) {
  const reply = {
    kind: 'page',
    bytes: new TextEncoder().encode(JSON.stringify(body)),
  } as const;
  permit?.consumeDecodedBytes(reply.bytes.byteLength);
  return reply;
}

export function options(readPage: JumiaHistoryPageReader) {
  return {
    expected,
    knownCreatedProduct: true,
    deadline: Date.now() + 5_000,
    signal: new AbortController().signal,
    readPage,
  };
}

export const unavailable = {
  kind: 'unavailable',
  evidence: 'Saved, unverified',
};
