import { toGoogleListingCondition } from '@baci/shared/lib';
import { XMLParser } from 'fast-xml-parser';
import { expect, it } from 'vitest';
import { crossRemCatalogConfig } from './catalog-bindings';

type GoogleListing = {
  'g:id': string;
  'g:item_group_id'?: string;
  'g:condition': string;
  'g:link': string;
};

function findGoogleListing(
  byId: ReadonlyMap<string, GoogleListing>,
  listingId: string,
  variantId?: string
) {
  return (variantId ? byId.get(variantId) : undefined) ?? byId.get(listingId);
}

it('finds the original family listing when Google does not emit the SKU ID', () => {
  const item = {
    'g:id': 'portal',
    'g:condition': 'new',
    'g:link': 'https://example.test/portal?variantId=new-portal',
  };
  expect(
    findGoogleListing(new Map([[item['g:id'], item]]), 'portal', 'new-portal')
  ).toBe(item);
});

it('prefers the exact SKU when the original family ID is also present', () => {
  const sku = {
    'g:id': 'new-portal',
    'g:condition': 'new',
    'g:link': 'https://example.test/portal?variantId=new-portal',
  };
  const family = {
    'g:id': 'portal',
    'g:condition': 'refurbished',
    'g:link': 'https://example.test/portal?variantId=open-box-portal',
  };
  const byId = new Map([
    [family['g:id'], family],
    [sku['g:id'], sku],
  ]);
  expect(findGoogleListing(byId, family['g:id'], sku['g:id'])).toBe(sku);
});

it('retains the archived Lenovo identity for automatic restoration', () => {
  const id = 'a49c70f5-ba08-4ee5-8d22-008a105e31d1';
  expect(
    crossRemCatalogConfig.bindings.find((row) => row.listingId === id)
  ).toStrictEqual({
    listingId: id,
    variantId: id,
    productId: '91c5141c-f533-4502-8f82-20a6514dc251',
    condition: 'used',
  });
});

it.runIf(process.env.VERIFY_CROSSREM_LIVE_FEED === '1')(
  'checks all pinned active IDs and sellable identities against the live Google feed',
  async () => {
    const response = await fetch(
      'https://ogabassey.com/feeds/google-merchant.xml',
      {
        redirect: 'manual',
        signal: AbortSignal.timeout(20_000),
      }
    );
    expect(
      response.status,
      'The pinned Google feed URL did not return 200. Check the canonical URL and upstream feed health.'
    ).toBe(200);
    const parser = new XMLParser({
      parseTagValue: false,
      isArray: (_tag, path) => path === 'rss.channel.item',
    });
    const items: GoogleListing[] = parser.parse(await response.text()).rss
      .channel.item;
    const byId = new Map(items.map((item) => [item['g:id'], item]));
    expect(byId.size, 'Duplicate Google IDs make the source ambiguous').toBe(
      items.length
    );

    const mismatches: string[] = [];
    const missing = [];
    for (const binding of crossRemCatalogConfig.bindings) {
      if (binding.retired) continue;
      // A product may acquire a SKU while CrossRem retains its original ID.
      const item = findGoogleListing(
        byId,
        binding.listingId,
        binding.variantId
      );
      if (!item) {
        missing.push(binding);
        continue;
      }
      const variantId = new URL(item['g:link']).searchParams.get('variantId');
      if (
        (item['g:item_group_id'] ?? item['g:id']) !== binding.productId ||
        (variantId ?? undefined) !== binding.variantId ||
        (binding.offerId && item['g:id'] !== binding.offerId) ||
        item['g:condition'] !== toGoogleListingCondition(binding.condition)
      ) {
        mismatches.push(binding.listingId);
      }
    }
    if (missing.length) {
      const { allWithdrawalsVerified } = await import('./verified-withdrawals');
      expect(
        await allWithdrawalsVerified(crossRemCatalogConfig.merchantId, missing),
        'Some missing listings have no signed withdrawal evidence'
      ).toBe(true);
    }
    expect(
      mismatches.slice(0, 20),
      `${mismatches.length} pinned Google listing mismatches`
    ).toEqual([]);
  },
  25_000
);
