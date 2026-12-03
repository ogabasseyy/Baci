import { describe, expect, it } from 'vitest';
import { projectJumiaOperationalShopScope } from './web-operational-shop-scope';

const shopId = '11111111-1111-4111-8111-111111111111';
const ng = {
  name: 'Jumia NG',
  shortCode: 'NG1',
  code: 'jumia-ng',
  countryCode: 'NG',
  status: 'ACTIVE',
};
const gh = {
  name: 'Jumia GH',
  shortCode: 'GH1',
  code: 'jumia-gh',
  countryCode: 'GH',
  status: 'ACTIVE',
};
const oauth = { connectionType: 'oauth', shopId } as const;
const selfAuthorization = {
  connectionType: 'self_authorization',
  shopId,
  marketplaceKey: ng.code,
  countryCode: 'NG',
} as const;

const shops = (...clients: unknown[]) => [
  {
    id: shopId,
    name: 'Synthetic',
    businessClients: clients,
    email: 'synthetic@example.test',
  },
];
const siblingShop = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Synthetic sibling',
  email: 'sibling@example.test',
};

describe('Jumia operational shop evidence', () => {
  it('allows exact shop-wide OAuth orders for multiple active countries, but not stock', () => {
    expect(projectJumiaOperationalShopScope(200, shops(ng, gh), oauth)).toEqual(
      {
        shopId,
        orderCountries: ['GH', 'NG'],
        stockMarketplace: null,
      }
    );
  });

  it('projects the sole verified active marketplace for OAuth and Self Authorization stock', () => {
    for (const selection of [oauth, selfAuthorization]) {
      expect(
        projectJumiaOperationalShopScope(200, shops(ng), selection)
      ).toEqual({
        shopId,
        orderCountries: ['NG'],
        stockMarketplace: { marketplaceKey: ng.code, countryCode: 'NG' },
      });
    }
  });

  it.each([
    oauth,
    selfAuthorization,
  ])('keeps $connectionType scope when an unrelated shop has no business clients', (selection) => {
    expect(
      projectJumiaOperationalShopScope(
        200,
        [{ ...siblingShop, businessClients: [] }, ...shops(ng)],
        selection
      )
    ).toEqual({
      shopId,
      orderCountries: ['NG'],
      stockMarketplace: { marketplaceKey: ng.code, countryCode: 'NG' },
    });
  });

  it('accepts a complete shops envelope without treating pagination metadata as completeness', () => {
    const result = projectJumiaOperationalShopScope(
      200,
      { shops: shops(ng) },
      oauth
    );
    expect(result).toEqual({
      shopId,
      orderCountries: ['NG'],
      stockMarketplace: { marketplaceKey: ng.code, countryCode: 'NG' },
    });
  });

  it('holds self-authorized orders when two active clients share the selected country', () => {
    expect(
      projectJumiaOperationalShopScope(
        200,
        shops(ng, { ...ng, code: 'ng-second' }),
        selfAuthorization
      )
    ).toBeNull();
  });

  it('holds Self Authorization orders when a pending client shares the selected country', () => {
    expect(
      projectJumiaOperationalShopScope(
        200,
        shops(ng, { ...ng, code: 'other-ng', status: 'PENDING' }),
        selfAuthorization
      )
    ).toBeNull();
  });

  it('keeps exact Self Authorization orders with a different-country client, but not stock', () => {
    expect(
      projectJumiaOperationalShopScope(200, shops(ng, gh), selfAuthorization)
    ).toEqual({
      shopId,
      orderCountries: ['NG'],
      stockMarketplace: null,
    });
  });

  it('does not convert pending scope into a sole-active stock proof', () => {
    expect(
      projectJumiaOperationalShopScope(
        200,
        shops(ng, { ...gh, status: 'PENDING' }),
        oauth
      )
    ).toEqual({
      shopId,
      orderCountries: ['NG'],
      stockMarketplace: null,
    });
  });

  it.each([
    [206, shops(ng), oauth],
    [200, [...shops(ng), ...shops(gh)], oauth],
    [200, shops(ng, { ...ng, status: 'INACTIVE' }), oauth],
    [200, shops(ng, { ...gh, code: ' jumia-gh ' }), oauth],
    [200, shops(ng, { ...gh, status: 'unknown' }), oauth],
    [200, shops({ ...ng, countryCode: 'ZZ' }), oauth],
    [200, shops({ ...ng, countryCode: 'XX' }), oauth],
    [200, shops({ ...ng, shortCode: undefined }), oauth],
    [200, [{ ...shops(ng)[0], name: undefined }], oauth],
    [200, [...shops(ng), siblingShop], oauth],
    [200, [...shops(ng), { ...siblingShop, businessClients: [null] }], oauth],
    [200, [...shops(), { ...siblingShop, businessClients: [ng] }], oauth],
    [200, { shops: shops(ng), nextToken: 'partial' }, oauth],
    [200, shops(ng), { ...oauth, shopId: 'oauth' }],
    [
      200,
      [{ ...shops(ng)[0], id: 'ffffffff-ffff-ffff-ffff-ffffffffffff' }],
      { ...oauth, shopId: 'ffffffff-ffff-ffff-ffff-ffffffffffff' },
    ],
    [200, shops(gh), selfAuthorization],
    [
      200,
      Array.from({ length: 101 }, (_, i) => ({
        ...shops(ng)[0],
        id: `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`,
      })),
      oauth,
    ],
    [
      200,
      shops(
        ...Array.from({ length: 513 }, (_, i) => ({
          ...ng,
          code: `market-${i}`,
        }))
      ),
      oauth,
    ],
  ] as const)('holds malformed/incomplete/unbound evidence case %#', (status, body, selection) => {
    expect(
      projectJumiaOperationalShopScope(status, body, selection)
    ).toBeNull();
  });
});
