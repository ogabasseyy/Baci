import Link from 'next/link';
import { getGiftCardProductPath } from '@/lib/gift-cards/get-gift-card-product-path';
import type { getGiftCardPreviewCatalog } from '@/lib/gift-cards/preview-catalog';
import { asRoute } from '@/lib/routes';
import { giftCardRedemption } from './gift-card-storefront-details';

type CatalogCard = ReturnType<typeof getGiftCardPreviewCatalog>[number];

export function GiftCardCatalogDetails({
  cards,
  prefix,
}: {
  cards: readonly CatalogCard[];
  prefix: string;
}) {
  const brands = [...new Set(cards.map((card) => card.brand))];

  return (
    <section aria-labelledby="gift-card-catalog-heading" className="space-y-4">
      <h2 id="gift-card-catalog-heading" className="text-2xl font-semibold">
        Digital gift cards
      </h2>
      <p className="text-sm">
        These redemption codes are for the United States. Prices are shown in
        naira when requested.
      </p>
      <ul className="grid gap-4 sm:grid-cols-2">
        {brands.map((brand) => (
          <li key={brand} className="space-y-3 rounded-xl border p-4">
            <h3 className="font-semibold">{brand}</h3>
            <p className="text-sm">{giftCardRedemption[brand].use}</p>
            <dl className="space-y-1 text-sm">
              <dt className="font-medium">Account required</dt>
              <dd>{giftCardRedemption[brand].account}</dd>
            </dl>
            <a
              className="text-sm underline"
              href={giftCardRedemption[brand].link}
              target="_blank"
              rel="noopener noreferrer"
            >
              Redeem {brand} code{' '}
              <span className="sr-only">(opens in a new tab)</span>
            </a>
            <ul className="flex flex-wrap gap-2">
              {cards
                .filter((card) => card.brand === brand)
                .sort((left, right) => left.denomination - right.denomination)
                .map((card) => {
                  const path = getGiftCardProductPath(card.id);
                  const anchor = path.includes('?selection=')
                    ? '#gift-card-price'
                    : '';
                  return (
                    <li key={card.id}>
                      <Link
                        aria-label={`US $${card.denomination} ${brand}`}
                        className="inline-flex min-h-11 items-center rounded-md border px-3 text-sm font-medium hover:underline"
                        href={asRoute(`${prefix}${path}${anchor}`)}
                      >
                        {`US $${card.denomination}`}
                      </Link>
                    </li>
                  );
                })}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
