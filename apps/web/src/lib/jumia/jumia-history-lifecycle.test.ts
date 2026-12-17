import { describe, expect, it } from 'vitest';
import { retrievedProduct } from '@/schemas/jumia/catalog-products.test-fixtures';
import { projectJumiaHistoryLifecycle } from './jumia-history-lifecycle';

const [variation] = retrievedProduct.variations;
const [client] = variation.businessClients;
const scope = {
  productId: retrievedProduct.id,
  shopId: retrievedProduct.shop.id,
  variationId: variation.id,
  sellerSku: ' SKU/+&=? Exact ',
  businessClientCode: 'jumia-ng',
  countryCode: 'NG',
};
const otherVariationId = '10000000-0000-4000-8000-000000000001';
const otherProductId = '20000000-0000-4000-8000-000000000002';
const otherShopId = '30000000-0000-4000-8000-000000000003';
const approvedClient = { ...client, qc: { ...client.qc, status: 'APPROVED' } };
const sibling = {
  ...variation,
  id: otherVariationId,
  sellerSku: 'other-sku',
  businessClients: [approvedClient],
};
const unavailable = { kind: 'unavailable', evidence: 'Saved, unverified' };
const matched = {
  kind: 'matched',
  evidence: 'Saved, unverified',
  product: 'found',
  clientListing: 'deleted',
  qc: 'rejected',
  visibility: 'not-visible',
};

function readback(products: unknown[] = [retrievedProduct]) {
  return { products, isLastPage: true, nextToken: null };
}

const project = (response: unknown) =>
  projectJumiaHistoryLifecycle(response, scope);

function productWithClients(...businessClients: unknown[]) {
  return {
    ...retrievedProduct,
    variations: [{ ...variation, businessClients }],
  };
}

describe('projectJumiaHistoryLifecycle', () => {
  it('returns only display-safe observations, preserving explicit false and ignoring past approval', () => {
    const product = {
      ...productWithClients({
        ...client,
        privateProviderValue: 'not projected',
      }),
      status: 'ACTIVE',
      mappingEligible: true,
    };
    expect(project(readback([product]))).toEqual(matched);
  });

  it.each([
    ['APPROVED', 'INACTIVE', false, 'approved', 'inactive', 'not-visible'],
    ['PENDING', 'ACTIVE', true, 'pending', 'active', 'visible'],
    ['REJECTED', 'ACTIVE', true, 'rejected', 'active', 'visible'],
    ['NOT_READY_TO_QC', 'ACTIVE', true, 'not-ready-to-qc', 'active', 'visible'],
    [
      'UNFAMILIAR: private provider text',
      'ACTIVE',
      false,
      'unknown',
      'active',
      'not-visible',
    ],
    ['approved', 'DELETED', true, 'unknown', 'deleted', 'visible'],
  ])('keeps QC %j independent of listing %j and visibility %j', (status, listing, visible, wantQc, wantListing, wantVisibility) => {
    const observation = productWithClients({
      ...client,
      status: listing,
      visible,
      qc: { ...client.qc, status },
    });
    expect(project(readback([observation]))).toEqual({
      ...matched,
      qc: wantQc,
      clientListing: wantListing,
      visibility: wantVisibility,
    });
  });

  it('accepts nullable and optional catalog fields without supplying new evidence', () => {
    const observation = productWithClients({
      ...client,
      qc: {
        status: 'PENDING',
        updatedAt: client.qc.updatedAt,
        lastApprovedAt: client.qc.lastApprovedAt,
      },
      price: {},
      sku: null,
      visibleUpdatedAt: null,
    });
    expect(project(readback([observation]))).toEqual({
      ...matched,
      qc: 'pending',
    });
  });

  it.each([
    ['different product', { productId: otherProductId }],
    ['different shop', { shopId: otherShopId }],
    ['different variation', { variationId: otherVariationId }],
    ['trimmed SKU', { sellerSku: scope.sellerSku.trim() }],
    ['case-changed SKU', { sellerSku: scope.sellerSku.toLowerCase() }],
    ['different seller SKU', { sellerSku: retrievedProduct.parentSku }],
    ['different client', { businessClientCode: 'another-client' }],
    ['different country', { countryCode: 'EG' }],
    ['case-changed UUID', { productId: scope.productId.toUpperCase() }],
  ])('rejects approval for a %s', (_, patch) => {
    const observation = productWithClients(approvedClient);
    expect(
      projectJumiaHistoryLifecycle(readback([observation]), {
        ...scope,
        ...patch,
      })
    ).toEqual(unavailable);
  });

  it('never borrows approval from a different variation or business client', () => {
    const observation = {
      ...retrievedProduct,
      variations: [
        {
          ...variation,
          businessClients: [
            client,
            { ...approvedClient, code: 'other-client' },
          ],
        },
        sibling,
      ],
    };
    expect(project(readback([observation]))).toEqual(matched);
  });

  it('keeps the same SKU in a separate shop from lending approval', () => {
    const elsewhere = {
      ...retrievedProduct,
      id: otherProductId,
      shop: { id: otherShopId },
      variations: [{ ...sibling, sellerSku: variation.sellerSku }],
    };
    expect(project(readback([elsewhere, retrievedProduct]))).toEqual(matched);
  });

  it.each([
    ['exact product duplicate', [retrievedProduct, retrievedProduct]],
    [
      'product UUID alias',
      [
        retrievedProduct,
        { ...retrievedProduct, id: scope.productId.toUpperCase() },
      ],
    ],
    [
      'variation duplicate with a conflicting SKU',
      [
        {
          ...retrievedProduct,
          variations: [variation, { ...variation, sellerSku: 'other-sku' }],
        },
      ],
    ],
    [
      'same-shop SKU bound to a competing product',
      [
        retrievedProduct,
        {
          ...retrievedProduct,
          id: otherProductId,
          variations: [{ ...variation, id: otherVariationId }],
        },
      ],
    ],
    ['duplicate exact client', [productWithClients(client, approvedClient)]],
    [
      'duplicate client code with a conflicting country',
      [productWithClients(client, { ...approvedClient, countryCode: 'EG' })],
    ],
  ])('rejects the entire readback for %s', (_, products) => {
    expect(project(readback(products))).toEqual(unavailable);
  });

  it.each([
    [
      'an unpaired surrogate in a sibling client code',
      readback([
        productWithClients(client, {
          ...approvedClient,
          code: 'invalid\uD800',
        }),
      ]),
    ],
    [
      'an unpaired surrogate in a sibling seller SKU',
      readback([
        {
          ...retrievedProduct,
          variations: [variation, { ...sibling, sellerSku: 'invalid\uDFFF' }],
        },
      ]),
    ],
    ['missing product', readback([])],
    ['missing variation', readback([{ ...retrievedProduct, variations: [] }])],
    ['missing client', readback([productWithClients()])],
    [
      'missing visibility',
      readback([productWithClients({ ...client, visible: undefined })]),
    ],
    [
      'malformed visibility',
      readback([productWithClients({ ...client, visible: 'false' })]),
    ],
    [
      'malformed optional visibility timestamp',
      readback([
        productWithClients({
          ...client,
          visibleUpdatedAt: 'private freeform field',
        }),
      ]),
    ],
    [
      'missing QC',
      readback([productWithClients({ ...client, qc: undefined })]),
    ],
    [
      'unknown client listing status',
      readback([
        productWithClients({ ...client, status: 'FUTURE_PROVIDER_ENUM' }),
      ]),
    ],
    [
      'malformed unrelated product',
      readback([retrievedProduct, { id: otherProductId }]),
    ],
    [
      'missing completion marker',
      { products: [retrievedProduct], nextToken: null },
    ],
    [
      'missing cursor field',
      { products: [retrievedProduct], isLastPage: true },
    ],
    [
      'incomplete page with a matching product',
      { ...readback(), isLastPage: false, nextToken: 'opaque' },
    ],
    ['invalid envelope', null],
  ])('does not expose observations for %s', (_, response) => {
    expect(project(response)).toEqual(unavailable);
  });

  it.each([
    null,
    { ...scope, variationId: 'invalid-id' },
    { ...scope, sellerSku: ' \t ' },
    { ...scope, businessClientCode: '' },
    { ...scope, countryCode: 'NG/EG' },
  ])('rejects invalid trusted scope %j before displaying observations', (expected) => {
    expect(projectJumiaHistoryLifecycle(readback(), expected)).toEqual(
      unavailable
    );
  });

  it.each([
    'opaque',
    '',
  ])('rejects non-null terminal cursor %j', (nextToken) => {
    expect(project({ ...readback(), nextToken })).toEqual(unavailable);
  });

  it('caps the total product, variation and client identities in the readback', () => {
    const clients = Array.from({ length: 998 }, (_, index) => ({
      ...client,
      code: `other-${index}`,
    }));
    const atLimit = productWithClients(client, ...clients.slice(1));
    const aboveLimit = productWithClients(client, ...clients);
    expect(project(readback([atLimit]))).toEqual(matched);
    expect(project(readback([aboveLimit]))).toEqual(unavailable);
  });
});
