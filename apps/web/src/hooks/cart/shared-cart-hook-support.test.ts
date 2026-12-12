import { expect, it, vi } from 'vitest';
import {
  backoffMs,
  buildCommand,
  resolveCommandTarget,
} from './shared-cart-hook-support';
import { initialSharedCartState } from './shared-cart-state';
import {
  makeProviderCartLine,
  makeProviderProduct,
  makeProviderSnapshot,
} from './storefront-cart-provider.test-support';

it('never sends a temporary remove before the add has a confirmed line', () => {
  expect(
    resolveCommandTarget({ kind: 'temp', tempId: 'pending' }, null)
  ).toBeNull();
  expect(
    buildCommand(
      { kind: 'remove', target: { kind: 'temp', tempId: 'pending' } },
      initialSharedCartState
    )
  ).toBeNull();
});
it('retains a server grant on a prebuilt Santa import', () => {
  const input = {
    item: { productId: 'prod-1' },
    quantity: 1,
    isSantaOffer: true,
    santaOfferId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  };
  expect(
    buildCommand(
      {
        kind: 'add',
        product: makeProviderProduct(),
        tempId: 'import',
        quantity: 1,
        input,
      },
      initialSharedCartState
    )
  ).toEqual({ type: 'add', ...input });
});

it('bounds repeated retry delay', () => {
  expect(backoffMs(1000, 100)).toBe(30000);
});

function queuedSantaAdd(expiresAt: string) {
  return {
    kind: 'add' as const,
    quantity: 1,
    product: { ...makeProviderProduct(), max_discount_percentage: 2 },
    tempId: 'santa-1',
    attachments: {
      isSantaOffer: true,
      negotiatedUnitPriceMinor: 9800,
      negotiationStatus: 'accepted' as const,
    },
    options: {
      santaOffer: {
        santaOfferId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        productId: 'prod-1',
        slug: 'phone',
        name: 'Phone',
        catalogPrice: 100,
        grantedPrice: 98,
        currency: 'NGN',
        expiresAt,
      },
    },
  };
}

it('drops a queued Santa add if a fresh snapshot has that product or a different currency', () => {
  const intent = queuedSantaAdd(new Date(Date.now() + 60_000).toISOString());
  const state = {
    ...initialSharedCartState,
    confirmed: makeProviderSnapshot({ currency: 'NGN', lines: [] }),
  };

  expect(buildCommand(intent, state)).toMatchObject({
    type: 'add',
    quantity: 1,
    santaOfferId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    isSantaOffer: true,
    negotiatedUnitPriceMinor: 9800,
  });
  expect(
    buildCommand(intent, {
      ...state,
      confirmed: makeProviderSnapshot({
        currency: 'NGN',
        lines: [makeProviderCartLine({ negotiatedUnitPriceMinor: 9800 })],
      }),
    })
  ).toBeNull();
  expect(
    buildCommand(intent, {
      ...state,
      confirmed: makeProviderSnapshot({ currency: 'USD', lines: [] }),
    })
  ).toBeNull();
});

it('drops an unchanged queued Santa add at the exact expiry instant', () => {
  const expiresAt = '2026-12-26T00:00:00.000Z';
  const intent = queuedSantaAdd(expiresAt);
  const state = {
    ...initialSharedCartState,
    confirmed: makeProviderSnapshot({ currency: 'NGN', lines: [] }),
  };
  const clock = vi
    .spyOn(Date, 'now')
    .mockReturnValue(Date.parse(expiresAt) - 1);

  try {
    expect(buildCommand(intent, state)).toMatchObject({
      type: 'add',
      negotiatedUnitPriceMinor: 9800,
    });
    clock.mockReturnValue(Date.parse(expiresAt));
    expect(buildCommand(intent, state)).toBeNull();
  } finally {
    clock.mockRestore();
  }
});
