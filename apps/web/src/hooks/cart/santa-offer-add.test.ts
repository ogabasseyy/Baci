import { santaWishOfferReplySchema } from '@baci/shared/lib/santa-wish-offer';
import { describe, expect, it, vi } from 'vitest';
import { offerWithinSantaTerms } from '@/lib/chatwoot/santa-price-terms';
import {
  canAddSantaOffer,
  getSentSantaAdd,
  retainSentSantaAdd,
  verifySentSantaReplay,
} from './santa-offer-add';
import type { SharedCartPendingEntry } from './shared-cart-state';
import {
  makeProviderProduct,
  makeProviderSnapshot,
} from './storefront-cart-provider.test-support';

const offer = {
  productId: 'demo-phone',
  slug: 'phone',
  name: 'Phone',
  catalogPrice: 100,
  grantedPrice: 98,
  currency: 'NGN',
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
};
const product = {
  id: offer.productId,
  slug: offer.slug,
  price: offer.catalogPrice,
  manage_stock: true,
  stock: 1,
  max_discount_percentage: 2,
};

describe('canAddSantaOffer', () => {
  it('accepts one new unit at the exact catalog discount ceiling', () => {
    expect(canAddSantaOffer(offer, product, 1, false, 'NGN')).toBe(true);
  });

  it('accepts the exact fractional price the server issues over JSON', () => {
    const terms = {
      ...offer,
      catalogPrice: 99.99,
      maxDiscountPercentage: 2,
    };
    const verified = offerWithinSantaTerms(terms, 98.4201, 'NGN');
    expect(verified?.grantedPrice).toBe(98.43);
    const roundTripped = santaWishOfferReplySchema.parse(
      JSON.parse(
        JSON.stringify({
          reply: 'Santa’s price for Phone is ₦98.43.',
          offers: [{ ...verified, expiresAt: offer.expiresAt }],
        })
      )
    ).offers[0];
    expect(
      canAddSantaOffer(
        roundTripped,
        { ...product, price: 99.99 },
        1,
        false,
        'NGN'
      )
    ).toBe(true);
  });

  it('rejects catalog prices that are not exact in kobo', () => {
    expect(
      canAddSantaOffer(
        { ...offer, catalogPrice: 100.001, grantedPrice: 99 },
        { ...product, price: 100.001 },
        1,
        false,
        'NGN'
      )
    ).toBe(false);
  });

  it('rejects a quoted amount that would change when converted to kobo', () => {
    expect(
      canAddSantaOffer(
        { ...offer, grantedPrice: 98.001 },
        product,
        1,
        false,
        'NGN'
      )
    ).toBe(false);
  });

  it.each([
    { slug: 'another-phone' },
    { stock: 0 },
    { max_discount_percentage: 1 },
    { max_discount_percentage: undefined },
  ])('rejects a quote against different current product terms (%o)', (terms) => {
    expect(
      canAddSantaOffer(offer, { ...product, ...terms }, 1, false, 'NGN')
    ).toBe(false);
  });

  it.each([
    'USD',
    null,
    undefined,
    '',
  ])('rejects the quote when the cart currency is %s', (currency) => {
    expect(canAddSantaOffer(offer, product, 1, false, currency)).toBe(false);
  });
});

function makeSantaEntry(
  expiresAt = new Date(Date.now() + 60_000).toISOString()
): SharedCartPendingEntry {
  const santaProduct = {
    ...makeProviderProduct({ id: offer.productId }),
    max_discount_percentage: 2,
  };
  return {
    attempts: 1,
    operationId: 'op-1',
    state: 'queued',
    intent: {
      kind: 'add',
      tempId: 'temp-1',
      quantity: 1,
      product: santaProduct,
      options: { santaOffer: { ...offer, expiresAt } },
    },
  };
}

describe('sent Santa add recovery helpers', () => {
  const before = makeProviderSnapshot({ version: 3, lines: [] });
  const envelope = {
    operationId: 'op-1',
    expectedVersion: 3,
    command: {
      type: 'add' as const,
      quantity: 1,
      item: { productId: offer.productId },
      negotiatedUnitPriceMinor: 9800,
      negotiationStatus: 'pending' as const,
    },
  };

  it('retains and reads sent records only for retryable non-experience same-cart Santa adds', () => {
    const entry = makeSantaEntry();
    const sent = retainSentSantaAdd(entry, before, envelope, true, false);
    expect(sent).toEqual({ before, envelope });
    expect(
      retainSentSantaAdd(entry, before, envelope, false, false)
    ).toBeUndefined();
    expect(
      retainSentSantaAdd(entry, before, envelope, true, true)
    ).toBeUndefined();
    const withSent = { ...entry, santaSent: sent };
    expect(getSentSantaAdd(withSent, before)).toEqual(sent);
    expect(
      getSentSantaAdd(withSent, { ...before, cartId: 'other-cart' })
    ).toBeUndefined();
    expect(
      getSentSantaAdd(withSent, { ...before, merchantId: 'other-merchant' })
    ).toBeUndefined();
  });

  it('decides replay, drop, fail, or abort cleanly in verifySentSantaReplay', async () => {
    const sent = { before, envelope };
    const fetchSnapshot = vi.fn();

    await expect(
      verifySentSantaReplay(
        sent,
        makeSantaEntry('2020-01-01T00:00:00Z'),
        { ...before, version: 4 },
        {
          fetchSnapshot,
          isCurrent: () => true,
        }
      )
    ).resolves.toEqual({ kind: 'replay' });
    await expect(
      verifySentSantaReplay(sent, makeSantaEntry(), before, {
        fetchSnapshot,
        isCurrent: () => true,
      })
    ).resolves.toEqual({ kind: 'replay' });
    expect(fetchSnapshot).not.toHaveBeenCalled();

    const expired = makeSantaEntry('2020-01-01T00:00:00Z');
    fetchSnapshot.mockResolvedValueOnce({
      ok: true,
      warnings: [],
      snapshot: { ...before, version: 4 },
    });
    await expect(
      verifySentSantaReplay(sent, expired, before, {
        fetchSnapshot,
        isCurrent: () => true,
      })
    ).resolves.toEqual({ kind: 'replay' });

    fetchSnapshot.mockResolvedValueOnce({
      ok: true,
      warnings: [],
      snapshot: before,
    });
    await expect(
      verifySentSantaReplay(sent, expired, before, {
        fetchSnapshot,
        isCurrent: () => true,
      })
    ).resolves.toEqual({ kind: 'unconfirmed' });

    const completed = { ...before, version: 4, state: 'completed' as const };
    fetchSnapshot.mockResolvedValueOnce({
      ok: true,
      warnings: [],
      snapshot: completed,
    });
    await expect(
      verifySentSantaReplay(sent, expired, before, {
        fetchSnapshot,
        isCurrent: () => true,
      })
    ).resolves.toEqual({ kind: 'drop', snapshot: completed });

    fetchSnapshot.mockResolvedValueOnce({
      ok: false,
      code: 'temporarily_unavailable',
      retryable: true,
      snapshot: null,
    });
    await expect(
      verifySentSantaReplay(sent, expired, before, {
        fetchSnapshot,
        isCurrent: () => true,
      })
    ).resolves.toEqual({
      kind: 'fail',
      code: 'temporarily_unavailable',
      retryable: true,
      sent,
    });

    fetchSnapshot.mockResolvedValueOnce({
      ok: true,
      warnings: [],
      snapshot: before,
    });
    await expect(
      verifySentSantaReplay(sent, expired, before, {
        fetchSnapshot,
        isCurrent: () => false,
      })
    ).resolves.toEqual({ kind: 'aborted' });
  });
});
