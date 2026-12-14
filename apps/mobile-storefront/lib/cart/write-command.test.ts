import type { CartLine, CartSnapshot } from '@baci/shared/cart';
import { pendingCartBodySchema } from '@/schemas/cart-pending-request';
import { nativeWriteCommand, snapshotInputLines } from './write-command';

const line = (overrides: Record<string, unknown> = {}): CartLine =>
  ({
    id: 'line-1',
    item: { productId: 'prod-1' },
    quantity: 2,
    unitPriceMinor: 1000,
    lineTotalMinor: 2000,
    ...overrides,
  }) as CartLine;

const snapshot = (lines: CartLine[] = [line()]): CartSnapshot =>
  ({
    cartId: '22222222-2222-4222-8222-222222222222',
    currency: 'NGN',
    estimatedTotals: false,
    expiresAt: '2099-01-01T00:00:00.000Z',
    lines,
    merchantId: '11111111-1111-4111-8111-111111111111',
    state: 'active',
    subtotalMinor: 2000,
    totalMinor: 2000,
    version: 1,
  }) as CartSnapshot;

it('maps an add action to a cart command', () => {
  expect(
    nativeWriteCommand(
      { type: 'add', item: { product_id: 'prod-1', quantity: 3 } as never },
      snapshot()
    )
  ).toEqual({ type: 'add', item: { productId: 'prod-1' }, quantity: 3 });
});

it('maps clear and pins voucher adds to one unit', () => {
  expect(nativeWriteCommand({ type: 'clear' }, snapshot())).toEqual({
    type: 'clear',
  });
  expect(
    nativeWriteCommand(
      {
        type: 'add',
        item: {
          product_id: 'prod-1',
          quantity: 5,
          voucher_token: 'tok-1',
          voucher_award_id: 'award-1',
        } as never,
      },
      snapshot()
    )
  ).toMatchObject({
    type: 'add',
    quantity: 1,
    voucherToken: 'tok-1',
    voucherAwardId: 'award-1',
  });
});

it('toggles assurance from the confirmed line state', () => {
  expect(
    nativeWriteCommand({ type: 'assurance', id: 'line-1' }, snapshot())
  ).toEqual({ type: 'set_assurance', lineId: 'line-1', hasAssurance: true });
  expect(
    nativeWriteCommand(
      { type: 'assurance', id: 'line-1' },
      snapshot([line({ hasAssurance: true })])
    )
  ).toEqual({ type: 'set_assurance', lineId: 'line-1', hasAssurance: false });
  expect(
    nativeWriteCommand({ type: 'assurance', id: 'missing' }, snapshot())
  ).toBeNull();
});

it('maps quantity edits and removals with line existence checks', () => {
  expect(
    nativeWriteCommand(
      { type: 'quantity', id: 'line-1', quantity: 5 },
      snapshot()
    )
  ).toEqual({ type: 'set_quantity', lineId: 'line-1', quantity: 5 });
  expect(
    nativeWriteCommand(
      { type: 'quantity', id: 'line-1', quantity: 0 },
      snapshot()
    )
  ).toEqual({ type: 'remove', lineId: 'line-1' });
  expect(
    nativeWriteCommand({ type: 'remove', id: 'missing' }, snapshot())
  ).toBeNull();
});

it('uses line commands for negotiation and replaces only for group negotiation', () => {
  expect(
    nativeWriteCommand(
      { type: 'negotiate', id: 'line-1', price: 12.5 },
      snapshot()
    )
  ).toEqual({
    type: 'set_negotiated_price',
    lineId: 'line-1',
    negotiatedUnitPriceMinor: 1250,
  });
  expect(
    nativeWriteCommand(
      { type: 'clear_negotiation', id: 'line-1' },
      snapshot([line(), line({ id: 'unavailable', available: false })])
    )
  ).toEqual({
    type: 'set_negotiated_price',
    lineId: 'line-1',
    negotiatedUnitPriceMinor: null,
  });
  // A free or fully discounted line negotiates to zero, which the
  // shared command contract accepts as a non-negative price.
  expect(
    nativeWriteCommand(
      { type: 'negotiate', id: 'line-1', price: 0 },
      snapshot()
    )
  ).toEqual({
    type: 'set_negotiated_price',
    lineId: 'line-1',
    negotiatedUnitPriceMinor: 0,
  });
  expect(() =>
    nativeWriteCommand(
      { type: 'negotiate', id: 'line-1', price: -1 },
      snapshot()
    )
  ).toThrow(expect.objectContaining({ code: 'invalid_request' }));
  expect(
    nativeWriteCommand({ type: 'negotiate_group', total: 10 }, snapshot())
  ).toEqual({
    type: 'replace',
    lines: [
      {
        item: { productId: 'prod-1' },
        quantity: 2,
        negotiatedUnitPriceMinor: 500,
        negotiationStatus: 'accepted',
      },
    ],
  });
});

it('rejects invalid negotiation amounts', () => {
  expect(() =>
    nativeWriteCommand(
      { type: 'negotiate', id: 'line-1', price: -1 },
      snapshot()
    )
  ).toThrow();
  expect(() =>
    nativeWriteCommand(
      { type: 'negotiate_group', total: 10 },
      snapshot([line({ lineTotalMinor: 0 })])
    )
  ).toThrow();
});

it('projects snapshot lines into replace inputs', () => {
  expect(snapshotInputLines(snapshot())).toEqual([
    { item: { productId: 'prod-1' }, quantity: 2 },
  ]);
});

describe('exclusiveOffer add admission checks', () => {
  const validOffer = {
    currency: 'NGN',
    expiresAt: '2099-01-01T00:00:00.000Z',
  };

  it('preserves the grant in a canonical add and its persisted retry', () => {
    const santaOfferId = '99999999-9999-4999-8999-999999999999';
    const command = nativeWriteCommand(
      {
        type: 'add',
        exclusiveOffer: validOffer,
        item: {
          name: 'Phone',
          slug: 'phone',
          product_id: '33333333-3333-4333-8333-333333333333',
          price: 100,
          quantity: 1,
          isSantaOffer: true,
          santaOfferId,
          negotiatedPrice: 98,
          negotiationStatus: 'accepted',
        },
      },
      snapshot()
    );
    expect(command).toMatchObject({
      type: 'add',
      isSantaOffer: true,
      santaOfferId,
    });
    const body = {
      kind: 'command',
      cartId: snapshot().cartId,
      input: { operationId: 'add', expectedVersion: 1, command },
    };
    expect(pendingCartBodySchema.parse(body)).toEqual(body);
  });

  it('accepts valid discounted and full-price exclusive adds', () => {
    expect(
      nativeWriteCommand(
        {
          type: 'add',
          exclusiveOffer: validOffer,
          item: {
            product_id: 'prod-2',
            quantity: 1,
            price: 100,
            negotiatedPrice: 98.43,
            negotiationStatus: 'accepted',
          } as never,
        },
        snapshot()
      )
    ).toEqual({
      type: 'add',
      item: { productId: 'prod-2' },
      quantity: 1,
      isSantaOffer: true,
      negotiatedUnitPriceMinor: 9843,
      negotiationStatus: 'accepted',
    });

    expect(
      nativeWriteCommand(
        {
          type: 'add',
          exclusiveOffer: validOffer,
          item: {
            product_id: 'prod-2',
            quantity: 1,
            price: 100,
          } as never,
        },
        snapshot()
      )
    ).toEqual({
      type: 'add',
      item: { productId: 'prod-2' },
      quantity: 1,
      isSantaOffer: true,
    });
  });

  it.each([
    {
      label: 'currency mismatch',
      exclusiveOffer: { ...validOffer, currency: 'USD' },
      item: { product_id: 'prod-2', quantity: 1, price: 100 },
    },
    {
      label: 'expired offer',
      exclusiveOffer: { ...validOffer, expiresAt: '2020-01-01T00:00:00.000Z' },
      item: { product_id: 'prod-2', quantity: 1, price: 100 },
    },
    {
      label: 'malformed expiry',
      exclusiveOffer: { ...validOffer, expiresAt: 'not-a-date' },
      item: { product_id: 'prod-2', quantity: 1, price: 100 },
    },
    {
      label: 'quantity above one',
      exclusiveOffer: validOffer,
      item: { product_id: 'prod-2', quantity: 2, price: 100 },
    },
    {
      label: 'zero quantity',
      exclusiveOffer: validOffer,
      item: { product_id: 'prod-2', quantity: 0, price: 100 },
    },
    {
      label: 'inexact negotiated minor-unit price',
      exclusiveOffer: validOffer,
      item: {
        product_id: 'prod-2',
        quantity: 1,
        price: 100,
        negotiatedPrice: 98.001,
      },
    },
    {
      label: 'inexact catalog minor-unit price',
      exclusiveOffer: validOffer,
      item: {
        product_id: 'prod-2',
        quantity: 1,
        price: 100.005,
        negotiatedPrice: 98,
      },
    },
    {
      label: 'existing product already in snapshot',
      exclusiveOffer: validOffer,
      item: { product_id: 'prod-1', quantity: 1, price: 100 },
    },
  ])('rejects invalid_item on $label', ({ exclusiveOffer, item }) => {
    expect(() =>
      nativeWriteCommand(
        {
          type: 'add',
          exclusiveOffer,
          item: item as never,
        },
        snapshot()
      )
    ).toThrow(expect.objectContaining({ code: 'invalid_item' }));
  });

  it('pins Santa offer lines to one unit on quantity edits while permitting removal', () => {
    const pinned = new Set(['line-1']);
    expect(
      nativeWriteCommand(
        { type: 'quantity', id: 'line-1', quantity: 2 },
        snapshot(),
        pinned
      )
    ).toBeNull();
    expect(
      nativeWriteCommand(
        { type: 'quantity', id: 'line-1', quantity: 1 },
        snapshot(),
        pinned
      )
    ).toEqual({ type: 'set_quantity', lineId: 'line-1', quantity: 1 });
    expect(
      nativeWriteCommand(
        { type: 'quantity', id: 'line-1', quantity: 0 },
        snapshot(),
        pinned
      )
    ).toEqual({ type: 'remove', lineId: 'line-1' });
    expect(
      nativeWriteCommand(
        { type: 'quantity', id: 'line-1', quantity: 2 },
        snapshot([line({ isSantaOffer: true, quantity: 1 })]),
        new Set()
      )
    ).toBeNull();
  });

  it('honors explicit hasAssurance and expectedNegotiatedUnitPriceMinor on assurance commands', () => {
    expect(
      nativeWriteCommand(
        {
          type: 'assurance',
          id: 'line-1',
          hasAssurance: false,
          expectedNegotiatedUnitPriceMinor: 9_800_000,
        },
        snapshot([
          line({
            hasAssurance: true,
            negotiatedUnitPriceMinor: 9_800_000,
          }),
        ])
      )
    ).toEqual({
      type: 'set_assurance',
      lineId: 'line-1',
      hasAssurance: false,
    });

    expect(
      nativeWriteCommand(
        {
          type: 'assurance',
          id: 'line-1',
          hasAssurance: false,
          expectedNegotiatedUnitPriceMinor: 9_800_000,
        },
        snapshot([
          line({
            hasAssurance: true,
            negotiatedUnitPriceMinor: 10_500_000,
          }),
        ])
      )
    ).toBeNull();

    expect(
      nativeWriteCommand(
        {
          type: 'assurance',
          id: 'line-1',
          hasAssurance: false,
        },
        snapshot([line({ hasAssurance: false })])
      )
    ).toBeNull();
  });

  it('revalidates hasAssurance during group negotiation according to device threshold', () => {
    const phoneLine = line({
      id: 'phone-1',
      quantity: 1,
      unitPriceMinor: 10_000_000,
      lineTotalMinor: 10_000_000,
      hasAssurance: true,
    });
    const laptopLine = line({
      id: 'laptop-1',
      item: { productId: 'prod-2' },
      quantity: 1,
      unitPriceMinor: 10_000_000,
      lineTotalMinor: 10_000_000,
      hasAssurance: true,
    });

    expect(
      nativeWriteCommand(
        {
          type: 'negotiate_group',
          total: 196_000,
          lineAssuranceMeta: {
            'phone-1': { name: 'iPhone 15', category: 'Phones' },
            'laptop-1': { name: 'MacBook Air M3', category: 'Laptops' },
          },
        },
        snapshot([phoneLine, laptopLine])
      )
    ).toEqual({
      type: 'replace',
      lines: [
        {
          item: { productId: 'prod-1' },
          quantity: 1,
          hasAssurance: false,
          negotiatedUnitPriceMinor: 9_800_000,
          negotiationStatus: 'accepted',
        },
        {
          item: { productId: 'prod-2' },
          quantity: 1,
          hasAssurance: true,
          negotiatedUnitPriceMinor: 9_800_000,
          negotiationStatus: 'accepted',
        },
      ],
    });
  });
});
