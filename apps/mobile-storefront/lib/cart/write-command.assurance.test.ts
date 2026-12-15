import type { CartLine, CartSnapshot } from '@baci/shared/cart';
import { nativeWriteCommand } from './write-command';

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

describe('write-command assurance checks', () => {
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
