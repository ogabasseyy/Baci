import { describe, expect, it } from 'vitest';
import { matchesJumiaPreflightShopEvidence } from './jumia-preflight-shop-evidence';

const expected = { shopId: 'Shop-42', businessClientCode: 'NG-Jumia' };
const exactClient = {
  code: expected.businessClientCode,
  name: 'Nigeria marketplace',
  countryCode: 'NG',
  countryName: 'Nigeria',
  status: 'active',
  shortCode: 'JM',
};
const exactShop = {
  id: expected.shopId,
  name: 'Synthetic shop',
  email: 'shop@example.test',
  businessClients: [exactClient],
};

describe('matchesJumiaPreflightShopEvidence', () => {
  it('accepts the exact sole active NG client in a bare shop array', () => {
    expect(matchesJumiaPreflightShopEvidence([exactShop], expected)).toBe(true);
  });

  it('accepts a shops wrapper using the existing country and status rules', () => {
    const body = {
      shops: [
        { ...exactShop, id: 'Other-shop' },
        {
          ...exactShop,
          businessClients: [
            { ...exactClient, code: 'KE-Jumia', status: 'pending' },
            { ...exactClient, countryCode: ' ng ', status: 'ACTIVE' },
            { ...exactClient, code: 'GH-Jumia', status: 'inactive' },
          ],
        },
      ],
    };

    expect(matchesJumiaPreflightShopEvidence(body, expected)).toBe(true);
  });

  it.each([
    { nextToken: 'another-page' },
    { isLastPage: false },
  ])('rejects a wrapper that could be partial: %j', (metadata) => {
    const body = { shops: [exactShop], ...metadata };

    expect(matchesJumiaPreflightShopEvidence(body, expected)).toBe(false);
  });

  it.each([
    ' Shop-42 ',
    'shop-42',
    'Other-shop',
  ])('rejects a nonexact raw shop ID: %s', (id) => {
    expect(
      matchesJumiaPreflightShopEvidence([{ ...exactShop, id }], expected)
    ).toBe(false);
  });

  it.each([
    ' NG-Jumia ',
    'ng-jumia',
    'NG-Other',
  ])('rejects a nonexact raw client code: %s', (code) => {
    const body = [
      { ...exactShop, businessClients: [{ ...exactClient, code }] },
    ];

    expect(matchesJumiaPreflightShopEvidence(body, expected)).toBe(false);
  });

  it('does not normalize canonically equivalent Unicode client codes', () => {
    const body = [
      {
        ...exactShop,
        businessClients: [{ ...exactClient, code: 'NG-E\u0301' }],
      },
    ];

    expect(
      matchesJumiaPreflightShopEvidence(body, {
        ...expected,
        businessClientCode: 'NG-É',
      })
    ).toBe(false);
  });

  it('rejects duplicate exact shop IDs even when only one has the active client', () => {
    const body = [
      exactShop,
      {
        ...exactShop,
        businessClients: [{ ...exactClient, status: 'inactive' }],
      },
    ];

    expect(matchesJumiaPreflightShopEvidence(body, expected)).toBe(false);
  });

  it.each([
    { status: 'inactive' },
    { countryCode: 'GH' },
  ])('rejects a duplicate exact client code before status or country filtering: %j', (edit) => {
    const body = [
      {
        ...exactShop,
        businessClients: [exactClient, { ...exactClient, ...edit }],
      },
    ];

    expect(matchesJumiaPreflightShopEvidence(body, expected)).toBe(false);
  });

  it('rejects another active client even from a different country', () => {
    const body = [
      {
        ...exactShop,
        businessClients: [
          exactClient,
          { ...exactClient, code: 'GH-Jumia', countryCode: 'GH' },
        ],
      },
    ];

    expect(matchesJumiaPreflightShopEvidence(body, expected)).toBe(false);
  });

  it.each([
    { status: 'inactive' },
    { status: 'pending' },
    { countryCode: 'GH' },
  ])('rejects a sole exact client that does not prove active NG: %j', (edit) => {
    const body = [
      { ...exactShop, businessClients: [{ ...exactClient, ...edit }] },
    ];

    expect(matchesJumiaPreflightShopEvidence(body, expected)).toBe(false);
  });

  it.each([
    ['missing shops', {}],
    ['null body', null],
    ['empty shops', []],
    ['nonarray shops', { shops: exactShop }],
    ['unrelated malformed shop', [exactShop, { id: 'Other' }]],
    ['nonstring shop ID', [{ ...exactShop, id: 42 }]],
    ['empty clients', [{ ...exactShop, businessClients: [] }]],
    ['nonarray clients', [{ ...exactShop, businessClients: exactClient }]],
    ['null client', [{ ...exactShop, businessClients: [exactClient, null] }]],
    ['invalid shop email', [{ ...exactShop, email: 'invalid' }]],
    [
      'unsupported client status',
      [
        {
          ...exactShop,
          businessClients: [{ ...exactClient, status: 'unknown' }],
        },
      ],
    ],
    ['oversized shop field', [{ ...exactShop, name: 'x'.repeat(513) }]],
    [
      'oversized client field',
      [
        {
          ...exactShop,
          businessClients: [{ ...exactClient, name: 'x'.repeat(513) }],
        },
      ],
    ],
    [
      'too many shops',
      [
        exactShop,
        ...Array.from({ length: 100 }, (_, i) => ({
          ...exactShop,
          id: `other-${i}`,
        })),
      ],
    ],
    [
      'too many clients',
      [
        {
          ...exactShop,
          businessClients: [
            exactClient,
            ...Array.from({ length: 512 }, (_, i) => ({
              ...exactClient,
              code: `other-${i}`,
              status: 'inactive',
            })),
          ],
        },
      ],
    ],
    [
      'too many total clients across otherwise bounded shops',
      [
        exactShop,
        ...Array.from({ length: 2 }, (_, shop) => ({
          ...exactShop,
          id: `other-${shop}`,
          businessClients: Array.from({ length: 256 }, (_, client) => ({
            ...exactClient,
            code: `other-${client}`,
          })),
        })),
      ],
    ],
    [
      'oversized unrelated shop ID',
      [exactShop, { ...exactShop, id: 'É'.repeat(129) }],
    ],
    [
      'oversized inactive client code',
      [
        {
          ...exactShop,
          businessClients: [
            exactClient,
            { ...exactClient, code: 'É'.repeat(129), status: 'inactive' },
          ],
        },
      ],
    ],
  ])('rejects %s with no response details', (_name, body) => {
    expect(matchesJumiaPreflightShopEvidence(body, expected)).toBe(false);
  });

  it.each([
    '',
    ' ',
    'NG-\0',
    'NG-\ud800',
    'É'.repeat(129),
  ])('rejects an invalid or oversized exact match: %j', (identity) => {
    const body = [
      {
        ...exactShop,
        id: identity,
        businessClients: [{ ...exactClient, code: identity }],
      },
    ];

    expect(
      matchesJumiaPreflightShopEvidence(body, {
        shopId: identity,
        businessClientCode: identity,
      })
    ).toBe(false);
  });

  it('accepts exact non-ASCII identities at the 256-byte epoch limit', () => {
    const identity = 'É'.repeat(128);
    const body = [
      {
        ...exactShop,
        id: identity,
        businessClients: [{ ...exactClient, code: identity }],
      },
    ];

    expect(
      matchesJumiaPreflightShopEvidence(body, {
        shopId: identity,
        businessClientCode: identity,
      })
    ).toBe(true);
  });
});
