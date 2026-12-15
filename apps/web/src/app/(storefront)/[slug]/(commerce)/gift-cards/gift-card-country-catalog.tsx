import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { JsonLd } from '@/components/seo/json-ld';
import {
  getGiftCardAmount,
  getGiftCardCatalogPath,
  getGiftCardFamily,
  giftCardCatalogPath,
} from '@/lib/gift-cards/catalog-pages';
import { getGiftCardProductPath } from '@/lib/gift-cards/get-gift-card-product-path';
import { getGiftCardPreviewCatalog } from '@/lib/gift-cards/preview-catalog';
import { asRoute } from '@/lib/routes';
import { generateBreadcrumbSchema } from '@/lib/seo-utils';
import { buildStoreUrl } from '@/lib/store-url';
import { getStorefrontPathPrefix } from '@/lib/storefront-path-prefix';
import {
  buildGiftCardCatalogMetadata,
  getGiftCardCatalogMerchant,
} from './gift-card-catalog-metadata';

export type GiftCardFamilyPageProps = {
  params: Promise<{ slug: string; familySlug: string; countrySlug?: string }>;
  searchParams: Promise<{
    country?: string | string[];
    amount?: string | string[];
  }>;
};

async function resolveCatalogPage(params: GiftCardFamilyPageProps['params']) {
  const { slug, familySlug, countrySlug } = await params;
  const family = getGiftCardFamily(familySlug);
  if (!family) notFound();
  const market = family.markets.find(
    ({ slug: region }) => region === countrySlug
  );
  if (countrySlug && !market) notFound();
  const merchant = await getGiftCardCatalogMerchant(slug);
  if (!merchant) notFound();
  const path = getGiftCardCatalogPath(family, market);
  const storeUrl = buildStoreUrl(merchant);
  const title = market
    ? `${family.name} for ${market.name} Accounts`
    : family.name;
  return { family, market, merchant, path, storeUrl, title };
}

export async function giftCardFamilyMetadata({
  params,
}: GiftCardFamilyPageProps): Promise<Metadata> {
  const { family, market, path, storeUrl, title } =
    await resolveCatalogPage(params);
  return buildGiftCardCatalogMetadata({
    title,
    canonical: `${storeUrl}${path}`,
    description: market
      ? `See ${family.name} for ${market.name}. Check the required account region, face values and redemption steps before requesting a naira price.`
      : `Compare ${family.name} by account country. See each region’s denominations and how to redeem before choosing a digital gift card.`,
    index: market ? market.index : family.markets.some(({ index }) => index),
  });
}

export async function GiftCardCountryCatalog({
  params,
  searchParams,
}: GiftCardFamilyPageProps) {
  const { family, market, merchant, path, storeUrl, title } =
    await resolveCatalogPage(params);
  const [{ country, amount }, requestHeaders] = await Promise.all([
    searchParams,
    headers(),
  ]);
  const prefix = getStorefrontPathPrefix(requestHeaders, merchant);
  if (!market && typeof country === 'string') {
    const target = family.markets.find(({ slug }) => slug === country);
    if (target)
      redirect(asRoute(`${prefix}${getGiftCardCatalogPath(family, target)}`));
  }
  const familyPath = getGiftCardCatalogPath(family);
  const breadcrumbs = [
    { name: 'Ogabassey', url: storeUrl },
    { name: 'Gift Cards', url: `${storeUrl}${giftCardCatalogPath}` },
    { name: family.name, url: `${storeUrl}${familyPath}` },
    ...(market ? [{ name: market.name, url: `${storeUrl}${path}` }] : []),
  ];
  const selected = market ? getGiftCardAmount(market, amount) : undefined;
  const configuredCard = selected
    ? getGiftCardPreviewCatalog().find(({ id }) => id === selected[1])
    : undefined;
  const currency = market
    ? new Intl.NumberFormat('en-NG', {
        style: 'currency',
        currency: market.currency,
        currencyDisplay: 'narrowSymbol',
        maximumFractionDigits: 2,
      })
    : undefined;

  return (
    <main className="mx-auto max-w-3xl space-y-7 px-4 py-8">
      <JsonLd data={generateBreadcrumbSchema(breadcrumbs)} />
      <nav aria-label="Breadcrumb" className="flex flex-wrap gap-2 text-sm">
        <Link
          className="underline"
          href={asRoute(`${prefix}${giftCardCatalogPath}`)}
        >
          Gift Cards
        </Link>
        {market && (
          <Link className="underline" href={asRoute(`${prefix}${familyPath}`)}>
            {family.name}
          </Link>
        )}
      </nav>
      <header className="space-y-2">
        <h1 className="text-3xl font-bold">{title}</h1>
        <p>{family.use}</p>
        {market && (
          <p>
            <strong>Account region required</strong>{' '}
            {market.accountRequirement ??
              `${family.account} set to ${market.name}.`}
          </p>
        )}
      </header>
      {family.markets.length > 1 && (
        <section aria-label="Choose your account region" className="space-y-3">
          <form
            method="get"
            action={asRoute(`${prefix}${familyPath}`)}
            className="flex flex-wrap items-end gap-3"
          >
            <label className="grid gap-1" htmlFor="gift-card-country">
              Account country
              <select
                id="gift-card-country"
                name="country"
                defaultValue={market?.slug ?? ''}
                required
                className="min-h-11 rounded-md border bg-store-background px-3 text-store-background-text"
              >
                <option value="" disabled>
                  Choose a country
                </option>
                {family.markets.map((entry) => (
                  <option key={entry.slug} value={entry.slug}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </label>
            <button className="min-h-11 rounded-md border px-3" type="submit">
              View amounts
            </button>
          </form>
          <ul className="flex flex-wrap gap-x-4">
            {family.markets.map((entry) => (
              <li key={entry.slug}>
                <Link
                  className="inline-flex min-h-11 items-center underline"
                  aria-current={
                    market?.slug === entry.slug ? 'page' : undefined
                  }
                  href={asRoute(
                    `${prefix}${getGiftCardCatalogPath(family, entry)}`
                  )}
                >
                  {entry.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!market &&
        family.markets.length === 1 &&
        family.markets.map((entry) => (
          <Link
            key={entry.slug}
            className="inline-flex min-h-11 items-center rounded-md border px-3 underline"
            href={asRoute(`${prefix}${getGiftCardCatalogPath(family, entry)}`)}
          >
            View {entry.name} amounts
          </Link>
        ))}
      {market && currency && (
        <section aria-labelledby="gift-card-amounts" className="space-y-3">
          <h2 id="gift-card-amounts" className="text-xl font-semibold">
            Choose an amount
          </h2>
          <p>
            Face values are in {market.currency}. Select an amount to see
            whether a naira price is available.
          </p>
          <ul className="flex flex-wrap gap-2">
            {market.amounts.map(([value, sku]) => (
              <li key={sku}>
                <Link
                  prefetch={false}
                  aria-current={selected?.[1] === sku ? 'true' : undefined}
                  className="inline-flex min-h-11 items-center rounded-md border px-3 underline aria-current:border-current aria-current:font-semibold"
                  href={asRoute(`${prefix}${path}?amount=${value}`)}
                >
                  {currency.format(value)}
                </Link>
              </li>
            ))}
          </ul>
          {selected && (
            <p role="status">
              {configuredCard ? (
                <Link
                  className="inline-flex min-h-11 items-center underline"
                  href={asRoute(
                    `${prefix}${getGiftCardProductPath(configuredCard.id)}`
                  )}
                >
                  View naira price for {currency.format(selected[0])}
                </Link>
              ) : (
                `A naira price is currently unavailable for the ${currency.format(selected[0])} card.`
              )}
            </p>
          )}
        </section>
      )}
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">How to redeem</h2>
        <p>
          Check your account region before choosing a card. Use the issuer’s
          instructions to redeem your digital code.
        </p>
        <a
          className="inline-flex min-h-11 items-center underline"
          href={market?.redeemUrl ?? family.redeemUrl}
        >
          {family.brand} redemption instructions
        </a>
      </section>
    </main>
  );
}
