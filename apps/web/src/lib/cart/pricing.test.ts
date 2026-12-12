import { describe, expect, it } from 'vitest';
import { buildCartSnapshot } from './pricing';
import type { RawCartLine, RawCartState } from './repository';
import { parseLine } from './repository-envelope';

function line(overrides: Partial<RawCartLine> = {}): RawCartLine {
  return {
    assuranceRate: null,
    available: true,
    condition: null,
    hasAssurance: false,
    id: 'line-1',
    manageStock: true,
    negotiatedUnitPriceMinor: null,
    negotiationInvalidated: false,
    negotiationStatus: null,
    options: {},
    productId: '33333333-3333-4333-8333-333333333333',
    quantity: 2,
    stockQty: 10,
    unitPriceMinor: 2500,
    variantId: null,
    voucherAwardId: null,
    voucherToken: null,
    ...overrides,
  };
}

function raw(lines: RawCartLine[] = [line()]): RawCartState {
  return {
    cartId: '22222222-2222-4222-8222-222222222222',
    checkoutSessionId: null,
    currency: 'NGN',
    expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
    lines,
    merchantId: '11111111-1111-4111-8111-111111111111',
    replayed: false,
    state: 'active',
    version: 3,
  };
}

describe('buildCartSnapshot', () => {
  it('computes integer minor-unit totals from committed lines', () => {
    const { snapshot, warnings } = buildCartSnapshot(
      raw([line({ quantity: 2, unitPriceMinor: 2500 })])
    );

    expect(snapshot.cartId).toBe('22222222-2222-4222-8222-222222222222');
    expect(snapshot.version).toBe(3);
    expect(snapshot.lines).toHaveLength(1);
    expect(snapshot.lines[0].lineTotalMinor).toBe(5000);
    expect(snapshot.subtotalMinor).toBe(5000);
    expect(snapshot.totalMinor).toBe(5000);
    expect(snapshot.estimatedTotals).toBe(false);
    expect(warnings).toEqual([]);
  });

  it('includes per-line assurance premiums in the total', () => {
    const { snapshot } = buildCartSnapshot(
      raw([
        line({
          assuranceRate: 0.05,
          hasAssurance: true,
          quantity: 2,
          unitPriceMinor: 2500,
        }),
        line({ id: 'plain', quantity: 1, unitPriceMinor: 1000 }),
      ])
    );
    // Merchandise 6000 + assurance round(2500 x 2 x 0.05) = 250.
    expect(snapshot.subtotalMinor).toBe(6000);
    expect(snapshot.totalMinor).toBe(6250);
  });

  it('excludes access credentials and buyer records from the snapshot', () => {
    const { snapshot } = buildCartSnapshot(raw());

    expect(JSON.stringify(snapshot)).not.toContain('guest-a1');
    expect('principalId' in snapshot).toBe(false);
  });

  it('uses a valid negotiated unit price over the catalog price', () => {
    const { snapshot } = buildCartSnapshot(
      raw([
        line({
          negotiatedUnitPriceMinor: 2000,
          negotiationStatus: 'accepted',
          quantity: 1,
          unitPriceMinor: 2500,
        }),
      ])
    );

    expect(snapshot.lines[0]).toMatchObject({
      catalogUnitPriceMinor: 2500,
      lineTotalMinor: 2000,
      unitPriceMinor: 2000,
    });
    expect(snapshot.totalMinor).toBe(2000);
  });

  it('prices an accepted zero negotiated price at zero', () => {
    const { snapshot } = buildCartSnapshot(
      raw([
        line({
          negotiatedUnitPriceMinor: 0,
          negotiationStatus: 'accepted',
          quantity: 2,
          unitPriceMinor: 2500,
        }),
      ])
    );

    expect(snapshot.lines[0].lineTotalMinor).toBe(0);
    expect(snapshot.totalMinor).toBe(0);
  });

  it('warns and reprices when the service invalidated a negotiation', () => {
    const { snapshot, warnings } = buildCartSnapshot(
      raw([
        line({
          negotiatedUnitPriceMinor: null,
          negotiationInvalidated: true,
          quantity: 1,
          unitPriceMinor: 2500,
        }),
      ])
    );

    expect(snapshot.lines[0].lineTotalMinor).toBe(2500);
    expect(snapshot.estimatedTotals).toBe(true);
    expect(warnings).toContainEqual({
      code: 'negotiation_invalidated',
      lineId: 'line-1',
      message: expect.any(String),
    });
  });

  it('prices voucher lines at zero while keeping their identity', () => {
    const { snapshot } = buildCartSnapshot(
      raw([
        line({
          quantity: 1,
          unitPriceMinor: 2500,
          voucherAwardId: 'award-1',
          voucherToken: 'token-1',
        }),
      ])
    );

    expect(snapshot.lines[0].lineTotalMinor).toBe(0);
    expect(snapshot.lines[0].voucherAwardId).toBe('award-1');
    expect(snapshot.totalMinor).toBe(0);
  });

  it('flags unavailable lines with stale totals instead of dropping them', () => {
    const { snapshot, warnings } = buildCartSnapshot(
      raw([line({ available: false, quantity: 1, unitPriceMinor: 2500 })])
    );

    expect(snapshot.lines).toHaveLength(1);
    expect(snapshot.estimatedTotals).toBe(true);
    expect(warnings).toContainEqual({
      code: 'unavailable_line',
      lineId: 'line-1',
      message: expect.any(String),
    });
  });

  it('warns on out-of-stock lines without blocking the snapshot', () => {
    const { snapshot, warnings } = buildCartSnapshot(
      raw([line({ manageStock: true, quantity: 1, stockQty: 0 })])
    );

    expect(snapshot.lines[0].lineTotalMinor).toBe(2500);
    expect(warnings).toContainEqual({
      code: 'out_of_stock',
      lineId: 'line-1',
      message: expect.any(String),
    });
  });

  it('sums multiple lines and keeps an empty cart active with zero totals', () => {
    const multi = buildCartSnapshot(
      raw([
        line({ id: 'line-1', quantity: 1, unitPriceMinor: 1000 }),
        line({ id: 'line-2', quantity: 3, unitPriceMinor: 500 }),
      ])
    );
    expect(multi.snapshot.totalMinor).toBe(2500);

    const empty = buildCartSnapshot(raw([]));
    expect(empty.snapshot.state).toBe('active');
    expect(empty.snapshot.totalMinor).toBe(0);
    expect(empty.warnings).toEqual([]);
  });
});

describe('pending and rejected negotiations', () => {
  it('prices pending and rejected proposals at catalog, never at the proposal', () => {
    for (const negotiationStatus of ['pending', 'rejected'] as const) {
      const { snapshot } = buildCartSnapshot(
        raw([
          line({
            negotiatedUnitPriceMinor: 2000,
            negotiationStatus,
            quantity: 2,
            unitPriceMinor: 2500,
          }),
        ])
      );

      expect(snapshot.lines[0].lineTotalMinor).toBe(5000);
      expect(snapshot.totalMinor).toBe(5000);
    }
  });
});

it('drops an accepted negotiation invalidated by a catalog change', () => {
  const result = buildCartSnapshot(
    raw([
      line({
        negotiationStatus: 'accepted',
        negotiatedUnitPriceMinor: 2000,
        negotiationInvalidated: true,
        unitPriceMinor: 3000,
        quantity: 2,
      }),
    ])
  );
  expect(result.snapshot.totalMinor).toBe(6000);
  expect(result.snapshot.lines[0].negotiatedUnitPriceMinor).toBeUndefined();
});

it.each([
  { voucherToken: 'token-only', voucherAwardId: null },
  { voucherToken: null, voucherAwardId: 'award-only' },
])('keeps incomplete voucher pairs catalog-priced: %j', (credentials) => {
  const { snapshot } = buildCartSnapshot(
    raw([line({ ...credentials, quantity: 2 })])
  );
  expect(snapshot.lines[0].unitPriceMinor).toBe(2500);
  expect(snapshot.totalMinor).toBe(5000);
});

it('preserves authoritative isSantaOffer markers only when true', () => {
  const { snapshot } = buildCartSnapshot(
    raw([
      line({ id: 'santa', quantity: 1, isSantaOffer: true }),
      line({ id: 'plain', quantity: 2 }),
    ])
  );
  expect(snapshot.lines[0]?.isSantaOffer).toBe(true);
  expect(snapshot.lines[1]?.isSantaOffer).toBeUndefined();
});

it('carries only the originating Santa operation from the RPC into the cart snapshot', () => {
  const source = line({ quantity: 1, isSantaOffer: true });
  const santaOperationId = 'commit-123';
  const parsed = parseLine({
    ...source,
    santaOperationId,
    santaOfferId: 'private-grant',
  });
  if (!parsed) throw new Error('Unexpected invalid RPC line');
  const { snapshot } = buildCartSnapshot(raw([parsed]));
  expect(snapshot.lines[0]?.santaOperationId).toBe(santaOperationId);
  expect(snapshot.lines[0]).not.toHaveProperty('santaOfferId');
  for (const data of [
    { isSantaOffer: false, santaOperationId },
    { santaOperationId: '' },
    { santaOperationId: 1 },
    { santaOperationId: 'a'.repeat(129) },
  ]) {
    expect(parseLine({ ...source, ...data })?.santaOperationId).toBeUndefined();
  }
});
