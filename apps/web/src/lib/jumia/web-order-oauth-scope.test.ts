import { describe, expect, it } from 'vitest';
import { projectJumiaOperationalShopScope } from './web-operational-shop-scope';
import {
  getJumiaOAuthOrderQueryFilters,
  isJumiaOAuthOrderInScope,
  isJumiaOAuthOrderItemInScope,
  parseJumiaOAuthOrderScope,
} from './web-order-oauth-scope';

const shopId = 'a4435242-ecfa-4df0-9bc4-b32d3fed27d7';
const familyId = 'bc76a900-3668-4eda-a939-fc142bba4e6f';
const otherShop = 'de782837-2ae4-4ccf-8b68-272c556897a6';
const maxCredentialVersion = '9223372036854775807';
const allObservedCountries = [
  'CI',
  'DZ',
  'EG',
  'GH',
  'KE',
  'MA',
  'NG',
  'SN',
  'TN',
  'UG',
  'ZA',
];

function candidate() {
  return {
    connectionType: 'oauth',
    shopId,
    familyId,
    credentialVersion: '3',
    orderCountries: ['GH', 'NG'],
  };
}

function verifiedShop() {
  const observation = projectJumiaOperationalShopScope(
    200,
    [
      {
        id: shopId,
        name: 'Synthetic shop',
        email: 'shop@example.test',
        businessClients: [
          {
            name: 'Nigeria',
            shortCode: 'NG',
            code: 'market-ng',
            countryCode: 'NG',
            status: 'ACTIVE',
          },
          {
            name: 'Ghana',
            shortCode: 'GH',
            code: 'market-gh',
            countryCode: 'GH',
            status: 'ACTIVE',
          },
          {
            name: 'Kenya',
            shortCode: 'KE',
            code: 'market-ke',
            countryCode: 'KE',
            status: 'INACTIVE',
          },
        ],
      },
    ],
    { connectionType: 'oauth', shopId }
  );
  if (!observation) throw Error('Missing synthetic observation');
  const scope = parseJumiaOAuthOrderScope({
    ...candidate(),
    shopId: observation.shopId,
    orderCountries: observation.orderCountries,
  });
  if (!scope) throw Error('Missing parsed OAuth order scope');
  return scope;
}

describe('Jumia OAuth order scope shape', () => {
  it('accepts the exact country set emitted by the verified shop projection', () => {
    expect(verifiedShop()).toStrictEqual({
      connectionType: 'oauth',
      shopId,
      familyId,
      credentialVersion: '3',
      orderCountries: ['GH', 'NG'],
    });
  });

  it('accepts the inclusive country-count and signed bigint bounds', () => {
    expect(
      parseJumiaOAuthOrderScope({
        ...candidate(),
        credentialVersion: maxCredentialVersion,
        orderCountries: allObservedCountries,
      })
    ).toMatchObject({
      credentialVersion: maxCredentialVersion,
      orderCountries: allObservedCountries,
    });
    expect(
      parseJumiaOAuthOrderScope({
        ...candidate(),
        credentialVersion: '1',
        orderCountries: ['NG'],
      })
    ).toMatchObject({ credentialVersion: '1', orderCountries: ['NG'] });
  });

  it.each([
    ['self authorization', { connectionType: 'self_authorization' }],
    ['unknown connection type', { connectionType: 'OAuth' }],
    ['missing family ID', { familyId: undefined }],
    ['placeholder shop ID', { shopId: 'oauth' }],
    ['placeholder family ID', { familyId: 'default' }],
    ['nil shop ID', { shopId: '00000000-0000-0000-0000-000000000000' }],
    ['nil family ID', { familyId: '00000000-0000-0000-0000-000000000000' }],
    ['all-f shop ID', { shopId: 'ffffffff-ffff-ffff-ffff-ffffffffffff' }],
    ['all-f family ID', { familyId: 'ffffffff-ffff-ffff-ffff-ffffffffffff' }],
    ['upper-case shop ID', { shopId: shopId.toUpperCase() }],
    ['upper-case family ID', { familyId: familyId.toUpperCase() }],
    ['whitespace after shop ID', { shopId: `${shopId} ` }],
    ['number credential version', { credentialVersion: 3 }],
    ['zero credential version', { credentialVersion: '0' }],
    ['negative credential version', { credentialVersion: '-3' }],
    ['padded credential version', { credentialVersion: '03' }],
    ['whitespace in credential version', { credentialVersion: '3\n' }],
    [
      'overflowing credential version',
      { credentialVersion: '9223372036854775808' },
    ],
    [
      'overlong credential version',
      { credentialVersion: '10000000000000000000' },
    ],
    ['collapsed scalar country', { orderCountries: 'NG' }],
    ['empty country set', { orderCountries: [] }],
    ['unsorted countries', { orderCountries: ['NG', 'GH'] }],
    ['repeated country', { orderCountries: ['GH', 'GH', 'NG'] }],
    ['lower-case country', { orderCountries: ['GH', 'ng'] }],
    ['padded country', { orderCountries: ['GH', 'NG '] }],
    ['unsupported country', { orderCountries: ['GH', 'US'] }],
    [
      'overlong country set',
      { orderCountries: [...allObservedCountries, 'ZA'] },
    ],
    ['extra country', { countryCode: 'NG' }],
    ['extra marketplace', { marketplaceKey: 'oauth' }],
    ['extra authorization', { authorizationId: familyId }],
    ['unknown property with undefined value', { extra: undefined }],
  ])('rejects %s', (_reason, replacement) => {
    expect(
      parseJumiaOAuthOrderScope({ ...candidate(), ...replacement })
    ).toBeNull();
  });

  it('requires only the exact own data fields', () => {
    const { familyId, ...withoutFamily } = candidate();
    const inherited = Object.assign(Object.create({ familyId }), withoutFamily);
    const hiddenExtra = Object.defineProperty(candidate(), 'extra', {
      value: true,
    });
    const symbolExtra = { ...candidate(), [Symbol('extra')]: true };
    const accessor = Object.defineProperty(candidate(), 'familyId', {
      get: () => {
        throw Error('must not read getter');
      },
    });

    for (const value of [
      null,
      [],
      inherited,
      hiddenExtra,
      symbolExtra,
      accessor,
    ]) {
      expect(parseJumiaOAuthOrderScope(value)).toBeNull();
    }
  });

  it('rejects oversized country arrays without reading their entries', () => {
    const orderCountries = [...allObservedCountries, 'ZA'];
    Object.defineProperty(orderCountries, 0, {
      get: () => {
        throw Error('must not read oversized array');
      },
    });

    expect(
      parseJumiaOAuthOrderScope({ ...candidate(), orderCountries })
    ).toBeNull();
  });

  it('does not accept missing array entries from a prototype or extra array properties', () => {
    const inheritedCountry = new Array<string>(1);
    Object.setPrototypeOf(inheritedCountry, { 0: 'NG' });
    const extraProperty = Object.assign(['NG'], { countryCode: 'NG' });

    for (const orderCountries of [inheritedCountry, extraProperty]) {
      expect(
        parseJumiaOAuthOrderScope({ ...candidate(), orderCountries })
      ).toBeNull();
    }
  });

  it('copies and freezes parsed values instead of retaining input references', () => {
    const input = candidate();
    const scope = parseJumiaOAuthOrderScope(input);
    if (!scope) throw Error('Missing parsed OAuth order scope');

    input.shopId = otherShop;
    input.familyId = otherShop;
    input.credentialVersion = '4';
    input.orderCountries[0] = 'KE';
    input.orderCountries.push('ZA');

    expect(scope).toStrictEqual(candidate());
    expect(Object.isFrozen(scope)).toBe(true);
    expect(Object.isFrozen(scope.orderCountries)).toBe(true);
  });
});

describe('Jumia OAuth order reads', () => {
  it('projects only the exact shop filter; country is absent', () => {
    expect(getJumiaOAuthOrderQueryFilters(verifiedShop())).toStrictEqual({
      shopId,
    });
  });

  it('requires the exact singleton shop and one of the observed countries', () => {
    const scope = verifiedShop();
    for (const [code, expected] of [
      ['GH', true],
      ['NG', true],
      ['KE', false],
      ['ng', false],
    ] as const) {
      expect(
        isJumiaOAuthOrderInScope(scope, {
          shopIds: [shopId],
          country: { code },
        })
      ).toBe(expected);
    }
    for (const shopIds of [
      [],
      [otherShop],
      [shopId, otherShop],
      [shopId, shopId],
    ]) {
      expect(
        isJumiaOAuthOrderInScope(scope, { shopIds, country: { code: 'NG' } })
      ).toBe(false);
    }
  });

  it('binds the item to the chosen order country as well as the verified set and shop', () => {
    const scope = verifiedShop();
    const nigeria = { shopIds: [shopId], country: { code: 'NG' } };
    const ghana = { shopIds: [shopId], country: { code: 'GH' } };
    const kenya = { shopIds: [shopId], country: { code: 'KE' } };
    const item = { shopId, country: { code: 'NG' } };

    expect(isJumiaOAuthOrderItemInScope(scope, nigeria, item)).toBe(true);
    expect(isJumiaOAuthOrderItemInScope(scope, ghana, item)).toBe(false);
    expect(
      isJumiaOAuthOrderItemInScope(scope, kenya, {
        shopId,
        country: { code: 'KE' },
      })
    ).toBe(false);
    expect(
      isJumiaOAuthOrderItemInScope(scope, nigeria, {
        ...item,
        shopId: otherShop,
      })
    ).toBe(false);
    expect(
      isJumiaOAuthOrderItemInScope(
        scope,
        { ...nigeria, shopIds: [otherShop] },
        item
      )
    ).toBe(false);
  });
});
