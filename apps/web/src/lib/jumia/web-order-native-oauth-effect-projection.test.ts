import { describe, expect, it, vi } from 'vitest';
import { logger } from '@/lib/logger';
import { item, order } from './order-sync.test-helpers';
import { buildJumiaCanonicalFields } from './order-sync-import-fields';
import { getJumiaOrderListingFingerprint } from './web-order-listing-fingerprint';
import { buildJumiaNativeOAuthOrderEffectProjection } from './web-order-native-oauth-effect-projection';
import { parseJumiaOAuthOrderScope } from './web-order-oauth-scope';

const leaseId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const shopId = 'f1111111-1111-4111-8111-111111111111';
const otherShop = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const gh = { code: 'GH', name: 'Ghana', currencyCode: 'GHS' };
const ng = { code: 'NG', name: 'Nigeria', currencyCode: 'NGN' };

function fixture(country = ng, observed = ['GH', 'NG'], count = 2) {
  const authority = parseJumiaOAuthOrderScope({
    connectionType: 'oauth',
    shopId,
    familyId: 'f2222222-2222-4222-8222-222222222222',
    credentialVersion: '8',
    orderCountries: observed,
  });
  if (!authority) throw new Error('Invalid test family');
  const listing = {
    ...order,
    shopIds: [shopId],
    country,
    totalItems: count,
    totalAmount: { currency: country.currencyCode, value: 250_000 },
  };
  return {
    leaseId,
    scope: {
      environment: 'staging' as const,
      merchantId: '22222222-2222-4222-8222-222222222222',
      integrationId: '11111111-1111-4111-8111-111111111111',
      shopId,
      authorizationId: null,
      countryCode: null,
      marketplaceKey: 'oauth' as const,
      oauthAuthority: authority,
    },
    member: {
      orderId: listing.id,
      countryCode: country.code,
      updatedAt: listing.updatedAt,
      listingFingerprint: getJumiaOrderListingFingerprint(listing),
      totalItems: count,
      status: 'pending' as const,
    },
    order: listing,
    itemsSample: {
      orderId: listing.id,
      orderNumber: listing.number,
      items: Array.from({ length: count }, (_, index) => ({
        ...item,
        id: `order-item-${count - index}`,
        shopId,
        country,
      })),
    },
  };
}
type Input = ReturnType<typeof fixture>;
type Edit = (input: Input) => void;
function denied(edit: Edit) {
  const input = fixture();
  edit(input);
  expect(buildJumiaNativeOAuthOrderEffectProjection(input)).toBeNull();
}

describe('native OAuth order effect projection', () => {
  it.each([
    gh,
    ng,
  ])('projects $code under the same exact family and shop', (country) => {
    const input = fixture(country);
    const output = buildJumiaNativeOAuthOrderEffectProjection(input);
    expect(output).not.toBeNull();
    expect(Object.keys(output ?? {})).toHaveLength(7);
    expect(output).toMatchObject({
      p_lease: leaseId,
      p_order: 'jumia-order-1',
      p_listing: input.member.listingFingerprint,
      p_effect_scope: {
        shopId,
        countryCode: country.code,
        itemAuthorities: [
          { orderItemId: 'order-item-2', shopId, countryCode: country.code },
          { orderItemId: 'order-item-1', shopId, countryCode: country.code },
        ],
      },
      p_projection: {
        order_number: 'JUMIA-12345',
        total: 250_000,
        currency: country.currencyCode,
        expected_item_count: 2,
        shipping_address: { country: 'Nigeria' },
      },
      p_items: [
        {
          line_id: 1,
          fulfillment_data: { jumia_order_item_id: 'order-item-2' },
        },
        {
          line_id: 2,
          fulfillment_data: { jumia_order_item_id: 'order-item-1' },
        },
      ],
      p_cache_frame: {
        currency: country.currencyCode,
        items: [{ id: 'order-item-2' }, { id: 'order-item-1' }],
      },
    });
  });

  it('clamps the same canonical subtotal as the legacy projector without logging', () => {
    const input = fixture(ng, ['NG'], 1);
    Object.assign(input.itemsSample.items[0] ?? {}, { shippingAmount: 3e5 });
    using warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const output = buildJumiaNativeOAuthOrderEffectProjection(input);
    expect(output?.p_projection.subtotal).toBe(0);
    expect(warn).not.toHaveBeenCalled();
    expect(
      buildJumiaCanonicalFields(input.order, input.itemsSample.items)
    ).toEqual(output?.p_projection);
    expect(warn).toHaveBeenCalledExactlyOnceWith({
      message: 'Clamped negative Jumia order subtotal to zero',
      jumiaOrderId: 'jumia-order-1',
      rawSubtotalMinor: -4_500_000,
      totalMinor: 25_000_000,
      shippingFeeMinor: 30_000_000,
      taxAmountMinor: 0,
      discountAmountMinor: 500_000,
    });
  });

  it('allows a singleton only with independently present matching country evidence', () => {
    const valid = fixture(gh, ['GH']);
    expect(
      buildJumiaNativeOAuthOrderEffectProjection(valid)?.p_effect_scope
        .countryCode
    ).toBe('GH');
    expect(
      buildJumiaNativeOAuthOrderEffectProjection(fixture(ng, ['GH']))
    ).toBeNull();
    Reflect.deleteProperty(valid.order, 'country');
    expect(buildJumiaNativeOAuthOrderEffectProjection(valid)).toBeNull();
  });

  it('returns a detached, recursively frozen projection without raw baggage', () => {
    const input = fixture();
    Object.assign(input.order, { extra: 'raw-order-baggage' });
    const first = input.itemsSample.items[0];
    if (!first) throw new Error('Missing synthetic item');
    Object.assign(first, { trackingNumber: 'raw-item-baggage' });
    const output = buildJumiaNativeOAuthOrderEffectProjection({
      ...input,
      member: { ...input.member, status: 'completed' },
    });
    expect(output).not.toBeNull();
    const assertFrozen = (value: unknown) => {
      if (!value || typeof value !== 'object') return;
      expect(Object.isFrozen(value)).toBe(true);
      for (const child of Object.values(value)) assertFrozen(child);
    };
    assertFrozen(output);
    first.id = 'mutated';
    expect(output?.p_items[0]?.fulfillment_data.jumia_order_item_id).toBe(
      'order-item-2'
    );
    expect(JSON.stringify(output)).not.toMatch(
      /raw-(?:order|item)-baggage|oauthAuthority/
    );
  });

  it.each([
    ['scope', { authorizationId: leaseId }],
    ['scope', { countryCode: 'NG' }],
    ['scope', { extra: true }],
    ['scope', { shopId: otherShop }],
    ['order', { shopIds: [otherShop] }],
    ['order', { shopIds: [shopId, shopId] }],
    ['order', { deliveryOption: 'express' }],
    ['member', { orderId: 'different' }],
    ['member', { countryCode: 'GH' }],
    ['member', { totalItems: 1 }],
    ['member', { status: 'held' }],
    ['member', { listingFingerprint: `v1:sha256:${'0'.repeat(64)}` }],
    ['itemsSample', { orderId: 'peer-order' }],
    ['itemsSample', { orderNumber: '98765' }],
  ] as const)('holds crossed or invalid %s evidence (%#)', (field, patch) => {
    denied((f) => Object.assign(f[field], patch));
  });

  it.each([
    ['scope', 'oauthAuthority'],
    ['member', 'countryCode'],
    ['itemsSample', 'orderId'],
    ['itemsSample', 'orderNumber'],
  ] as const)('holds missing %s.%s', (field, key) => {
    denied((f) => Reflect.deleteProperty(f[field], key));
  });

  it.each([
    '00000000-0000-0000-0000-000000000000',
    leaseId.toUpperCase(),
  ])('holds noncanonical lease %s', (invalid) => {
    denied((f) => Object.assign(f, { leaseId: invalid }));
  });

  it('holds a sentinel family', () => {
    denied((f) =>
      Object.assign(f.scope, {
        oauthAuthority: {
          ...f.scope.oauthAuthority,
          familyId: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
        },
      })
    );
  });

  it('holds equivalent but different provider update text', () => {
    denied((f) => {
      f.order.updatedAt = '2026-04-25T09:02:00+01:00';
      f.member.listingFingerprint = getJumiaOrderListingFingerprint(f.order);
    });
  });

  it.each([
    { country: gh },
    { country: undefined },
    { id: undefined },
    { shopId: otherShop },
    { id: 'é'.repeat(129) },
    { id: ' id ' },
    { paidPrice: 99_999_999.999 },
    { itemPrice: Number.POSITIVE_INFINITY },
  ])('holds a wrong or invalid item (%#)', (patch) => {
    denied((f) => Object.assign(f.itemsSample.items[0] ?? {}, patch));
  });

  const incompleteCases: [string, Edit][] = [
    [
      'duplicate item ID',
      (f) =>
        f.itemsSample.items.fill(
          f.itemsSample.items[0] as Input['itemsSample']['items'][number]
        ),
    ],
    ['missing item', (f) => f.itemsSample.items.pop()],
    ['sparse item', (f) => Reflect.deleteProperty(f.itemsSample.items, 0)],
  ];
  it.each(incompleteCases)('holds %s', (_name, edit) => denied(edit));

  it('bounds the exact count before projecting any items', () => {
    expect(
      buildJumiaNativeOAuthOrderEffectProjection(fixture(ng, ['NG'], 0))
    ).toBeNull();
    expect(
      buildJumiaNativeOAuthOrderEffectProjection(fixture(ng, ['NG'], 128))
        ?.p_items
    ).toHaveLength(128);
    expect(
      buildJumiaNativeOAuthOrderEffectProjection(fixture(ng, ['NG'], 129))
    ).toBeNull();
  });

  it('holds an oversized cache/item projection rather than truncating fields', () => {
    const input = fixture(ng, ['NG'], 128);
    input.itemsSample.items = input.itemsSample.items.map((sample) => ({
      ...sample,
      product: {
        ...sample.product,
        imageUrl: `https://example.com/${'a'.repeat(5000)}`,
      },
    }));
    expect(buildJumiaNativeOAuthOrderEffectProjection(input)).toBeNull();
  });

  it.each([
    [
      'noncanonical currency',
      { totalAmount: { currency: 'ngn', value: 250_000 } },
    ],
    [
      'money overflow',
      { totalAmount: { currency: 'NGN', value: 100_000_000 } },
    ],
    ['invalid provider timestamp', { createdAt: '2026-02-30T09:00:00Z' }],
    ['oversized listing', { deliveryOption: 'x'.repeat(32_769) }],
  ])('holds a hash-correct order with %s', (_name, patch) => {
    const input = fixture();
    Object.assign(input.order, patch);
    input.member.listingFingerprint = getJumiaOrderListingFingerprint(
      input.order
    );
    expect(buildJumiaNativeOAuthOrderEffectProjection(input)).toBeNull();
  });
});
