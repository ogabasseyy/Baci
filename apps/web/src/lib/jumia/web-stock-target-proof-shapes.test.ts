import { expect, it } from 'vitest';
import { lookup, selectVariation } from './web-stock-target-proof-shapes';

const shopId = '24d7d60b-090d-4748-b882-be243ac88ab1';
const parentSid = 'ed9da38f-4ea2-4e35-9ed7-e14f122e3402';
const variationSid = '4e83d664-a229-41f2-b7da-57391efb3323';
const market = { marketplaceKey: 'jumia-ng', countryCode: 'NG' };
const sellerSku = ' Écran L/新 ';
const changedAt = '2026-10-01T12:00:00Z';
const identity = lookup.parse({
  purpose: 'stock-target-read',
  lookupId: 'c4560706-f901-4719-8500-bf4a23436710',
  observationId: '28d0c3cc-27cd-4be0-9b23-6e08987fbb11',
  sellerSku,
  expiresAt: 1_800_000_000_000,
  marketplace: market,
  scope: {
    ...market,
    environment: 'staging',
    merchantId: '6b88af07-c336-4e70-bb76-6412e635b196',
    integrationId: '7f114840-09ca-4d6d-90a0-84514a37d98c',
    shopId,
    grantRevision: '9007199254740993',
    connectionType: 'self_authorization',
    authorizationId: 'f71a17d6-6e78-4716-bbb6-bfed52414134',
  },
});
const selected = {
  code: 'jumia-ng',
  name: 'Jumia',
  countryName: 'Nigeria',
  countryCode: 'NG',
  sku: 'synthetic-provider-sku',
  visible: true,
  visibleUpdatedAt: changedAt,
  status: 'ACTIVE',
  qc: { status: 'APPROVED', updatedAt: changedAt, lastApprovedAt: changedAt },
  price: { localCurrency: 'NGN', localValue: 1000, salePrice: null },
};
const deleted = {
  code: 'jumia-gh',
  name: 'Jumia',
  countryName: 'Ghana',
  countryCode: 'GH',
  sku: null,
  visible: false,
  visibleUpdatedAt: null,
  status: 'DELETED',
  qc: { status: 'REJECTED', updatedAt: changedAt, lastApprovedAt: changedAt },
  price: {
    localCurrency: null,
    localValue: null,
    currency: null,
    value: null,
    salePrice: null,
  },
};

function page(...businessClients: unknown[]) {
  return {
    products: [
      {
        id: parentSid,
        shop: { id: shopId },
        variations: [{ id: variationSid, sellerSku, businessClients }],
      },
    ],
    isLastPage: true,
    nextToken: null,
  };
}

it('accepts the sole active approved marketplace alongside documented nonactive siblings with nullable listing fields', () => {
  const inactive = {
    ...deleted,
    code: 'jumia-za',
    countryCode: 'ZA',
    status: 'INACTIVE',
  };
  expect(selectVariation(page(deleted, selected, inactive), identity)).toEqual({
    productSetSid: parentSid,
    variationSid,
  });
});

it.each([
  ['legacy null sibling status', [selected, { ...deleted, status: null }]],
  ['null selected status', [{ ...selected, status: null }, deleted]],
  ['missing sibling status', [selected, { ...deleted, status: undefined }]],
  ['pending sibling status', [selected, { ...deleted, status: 'PENDING' }]],
  ['unknown sibling status', [selected, { ...deleted, status: 'UNKNOWN' }]],
  ['malformed sibling row', [selected, null]],
  [
    'duplicate sibling code even under another country or inactive status',
    [selected, deleted, { ...deleted, countryCode: 'KE', status: 'INACTIVE' }],
  ],
  [
    'two active marketplace codes',
    [selected, { ...deleted, status: 'ACTIVE' }],
  ],
  [
    'selected marketplace is not approved',
    [{ ...selected, qc: { status: 'REJECTED' } }, deleted],
  ],
])('holds ambiguous catalog evidence: %s', (_case, clients) => {
  // The historical GPM PDF example used null statuses; the current required
  // enum does not. Nullable listing metadata is not a nullable status.
  expect(selectVariation(page(...clients), identity)).toBeNull();
});
