import { describe, expect, it } from 'vitest';
import { retrievedProduct } from '@/schemas/jumia/catalog-products.test-fixtures';
import { matchesCanonicalManualUpdateReadback } from './canonical-manual-update-readback';

const expected = {
  productId: 'd335de79-79c4-4403-b6eb-0ea6a0efe43e',
  variationId: '56243159-15b9-4b59-baba-e416b3c6c113',
  shopId: 'a8b5534b-277b-449c-97b7-c00979dd9c3a',
  sellerSku: ' SKU/+&=? Exact ',
  parentSku: 'parent-controller',
  variation: '1',
  businessClientCode: 'jumia-ng',
  countryCode: 'NG',
} as const;

const client = {
  ...retrievedProduct.variations[0].businessClients[0],
  status: 'ACTIVE',
  qc: {
    status: 'APPROVED',
    updatedAt: '2022-08-16T18:34:17.245137Z',
    lastApprovedAt: '2022-05-16T16:57:52.732856Z',
  },
};
const target = { ...retrievedProduct.variations[0], businessClients: [client] };
const product = { ...retrievedProduct, variations: [target] };
const sibling = {
  ...target,
  id: '783075d0-fcd3-4d12-8d4e-59316ab8c636',
  sellerSku: 'SKU-SIBLING',
  variation: '2',
};
const completePage = { products: [product], nextToken: null, isLastPage: true };

function matches(body: unknown, requestCursor: string | null = null) {
  return matchesCanonicalManualUpdateReadback(expected, {
    body,
    requestCursor,
  });
}

describe('canonical Jumia manual update readback', () => {
  it('matches the exact ACTIVE and APPROVED variation on the complete first page', () => {
    expect(matches(completePage)).toBe(true);
  });

  it('does not trade the target approval for a sibling QC state', () => {
    const body = {
      ...completePage,
      products: [
        {
          ...product,
          variations: [
            {
              ...sibling,
              businessClients: [
                { ...client, qc: { ...client.qc, status: 'PENDING' } },
              ],
            },
            target,
          ],
        },
      ],
    };

    expect(matches(body)).toBe(true);
  });

  it.each([
    ['no product', { ...completePage, products: [] }],
    ['a missing terminal marker', { products: [product], nextToken: null }],
    ['a missing response cursor', { products: [product], isLastPage: true }],
    ['a nonterminal first page', { ...completePage, isLastPage: false }],
    [
      'a next cursor on a terminal page',
      { ...completePage, nextToken: 'next' },
    ],
  ])('rejects %s', (_name, body) => {
    expect(matches(body)).toBe(false);
  });

  it('rejects a terminal page fetched with a request cursor', () => {
    expect(matches(completePage, 'continuation')).toBe(false);
  });

  it.each([
    ['product ID', { ...product, id: sibling.id }],
    ['shop', { ...product, shop: { id: sibling.id } }],
    ['parent SKU', { ...product, parentSku: 'other-family' }],
    ['variations', { ...product, variations: [] }],
  ])('rejects a wrong or missing %s', (_name, observed) => {
    expect(matches({ ...completePage, products: [observed] })).toBe(false);
  });

  it.each([
    ['variation ID', { ...target, id: sibling.id }],
    ['seller SKU', { ...target, sellerSku: target.sellerSku.trim() }],
    ['variation label', { ...target, variation: '2' }],
  ])('rejects a nonmatching %s', (_name, observed) => {
    expect(
      matches({
        ...completePage,
        products: [{ ...product, variations: [observed] }],
      })
    ).toBe(false);
  });

  it.each([
    ['duplicate variation ID', { ...sibling, id: target.id }],
    [
      'duplicate variation ID with different case',
      { ...sibling, id: target.id.toUpperCase() },
    ],
    ['product/variation ID collision', { ...sibling, id: product.id }],
    ['duplicate seller SKU', { ...sibling, sellerSku: target.sellerSku }],
    [
      'duplicate variation value despite distinct IDs and seller SKUs',
      { ...sibling, variation: target.variation },
    ],
    [
      'a sibling with a conflicting client',
      {
        ...sibling,
        businessClients: [{ ...client, code: 'jumia-ci', countryCode: 'CI' }],
      },
    ],
  ])('rejects %s', (_name, conflictingSibling) => {
    expect(
      matches({
        ...completePage,
        products: [{ ...product, variations: [target, conflictingSibling] }],
      })
    ).toBe(false);
  });

  it.each([
    ['duplicate product ID', product],
    [
      'a second family for the query',
      { ...product, id: sibling.id, parentSku: 'other-family', variations: [] },
    ],
  ])('rejects %s', (_name, otherProduct) => {
    expect(
      matches({ ...completePage, products: [product, otherProduct] })
    ).toBe(false);
  });

  it.each([
    ['no client', []],
    ['wrong client code', [{ ...client, code: 'jumia-other' }]],
    ['wrong country', [{ ...client, countryCode: 'CI' }]],
    ['inactive target', [{ ...client, status: 'INACTIVE' }]],
    ['deleted target', [{ ...client, status: 'DELETED' }]],
    [
      'pending target QC',
      [{ ...client, qc: { ...client.qc, status: 'PENDING' } }],
    ],
    [
      'rejected target QC',
      [{ ...client, qc: { ...client.qc, status: 'REJECTED' } }],
    ],
    ['malformed target QC', [{ ...client, qc: { status: 'APPROVED' } }]],
    ['duplicate client', [client, client]],
    [
      'extra active client',
      [client, { ...client, code: 'jumia-ci', countryCode: 'CI' }],
    ],
    [
      'extra inactive client',
      [
        client,
        { ...client, code: 'jumia-ci', countryCode: 'CI', status: 'INACTIVE' },
      ],
    ],
  ])('rejects %s', (_name, businessClients) => {
    expect(
      matches({
        ...completePage,
        products: [
          { ...product, variations: [{ ...target, businessClients }] },
        ],
      })
    ).toBe(false);
  });
});
