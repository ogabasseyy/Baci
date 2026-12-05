import { getSantaHolidayState } from '@baci/shared/lib/santa-holiday';
import Image from 'next/image';
import Link from 'next/link';
import { Suspense } from 'react';
import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import { IS_BLACK_FRIDAY_PREVIEW } from '@/config/ogabassey-black-friday';
import { getBlackFridayProducts } from '@/lib/ogabassey-black-friday';
import { asRoute } from '@/lib/routes';
import { BlackFridayCountdown } from './black-friday-countdown';
import { BlackFridayFilters } from './black-friday-filters';
import { getBlackFridayLineupView } from './black-friday-lineup-view';
import styles from './ogabassey-black-friday-page.module.css';
import { OgabasseySantaWishInfo } from './ogabassey-santa-wish-info';

interface BlackFridayPageProps {
  pathPrefix: string;
  filters?: Promise<Record<string, string | string[] | undefined>>;
}

type Lineup = ReturnType<typeof getBlackFridayProducts>;

export function OgabasseyBlackFridayPage(props: BlackFridayPageProps) {
  const lineup = getBlackFridayProducts();
  return (
    <section className={styles.page}>
      <header className={styles.hero}>
        <div className={styles.heroCopy}>
          {IS_BLACK_FRIDAY_PREVIEW ? (
            <p className={styles.preview}>Sample lineup</p>
          ) : null}
          <h1 className={styles.title}>
            Santa is <span className={styles.accent}>Coming</span>
          </h1>
          <BlackFridayCountdown />
          <div className={styles.heroDetails}>
            <Suspense fallback={null}>
              <BlackFridayHeroDetails lineup={lineup} />
            </Suspense>
          </div>
        </div>
        <Image
          alt=""
          className={styles.heroArt}
          width={280}
          height={280}
          src="/african-santa-head.svg"
          priority
        />
      </header>
      <OgabasseySantaWishInfo
        initialState={getSantaHolidayState()}
        pathPrefix={props.pathPrefix}
      />
      <section aria-label="Festive offers" className={styles.offers}>
        <div
          id="black-friday-offers"
          className={styles.offersAnchor}
          aria-hidden="true"
        />
        <Suspense fallback={<BlackFridayOffersLoading />}>
          <BlackFridayOffers {...props} lineup={lineup} />
        </Suspense>
      </section>
    </section>
  );
}

export async function BlackFridayHeroDetails({ lineup }: { lineup: Lineup }) {
  const products = await lineup.catch(() => []);
  if (!products.length) return null;

  return (
    <>
      <p className={styles.description}>
        Find your next upgrade in our festive Santa lineup.
      </p>
      <a className={styles.heroLink} href="#black-friday-offers">
        Shop the lineup <span aria-hidden="true">↓</span>
      </a>
    </>
  );
}

function BlackFridayOffersLoading() {
  return (
    <>
      <div
        className={styles.filtersPlaceholder}
        role="status"
        aria-label="Loading festive offers"
      />
      <div className={styles.products} aria-hidden="true">
        {[1, 2, 3, 4].map((card) => (
          <div className={styles.productPlaceholder} key={card} />
        ))}
      </div>
    </>
  );
}

export async function BlackFridayOffers({
  pathPrefix,
  filters,
  lineup = getBlackFridayProducts(),
}: BlackFridayPageProps & { lineup?: Lineup }) {
  const loadedProducts = await lineup.catch(() => null);
  const products = loadedProducts ?? [];
  const { products: matchingProducts, ...selection } = getBlackFridayLineupView(
    products,
    (await filters) ?? {}
  );

  return products.length ? (
    <>
      <BlackFridayFilters
        key={JSON.stringify(selection)}
        pathPrefix={pathPrefix}
        selection={selection}
        count={matchingProducts.length}
      />
      {matchingProducts.length ? (
        <ul aria-label="Matching products" className={styles.products}>
          {matchingProducts.map((product) => (
            <li key={product.id}>
              <Link
                className={styles.card}
                href={asRoute(`${pathPrefix}${product.href}`)}
                prefetch={false}
              >
                {product.image ? (
                  // A streamed fill image needs a containing block before CSS arrives.
                  <div
                    className={styles.image}
                    style={{ position: 'relative', aspectRatio: '1' }}
                  >
                    <CdnFormatImage
                      alt=""
                      className={styles.imageContent}
                      fill
                      style={{ objectFit: 'contain' }}
                      sizes="(min-width: 1280px) 240px, (min-width: 1024px) calc((100vw - 22rem) / 3), (min-width: 640px) 33vw, 50vw"
                      src={product.image}
                    />
                  </div>
                ) : null}
                <div className={styles.cardContent}>
                  <h2 className={styles.name}>{product.name}</h2>
                  <p className={styles.prices}>
                    <span className={styles.price}>{product.price}</span>
                    {product.compareAtPrice ? (
                      <s className={styles.comparePrice}>
                        <span className="sr-only">Original price </span>
                        {product.compareAtPrice}
                      </s>
                    ) : null}
                  </p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>No offers match these filters.</p>
      )}
    </>
  ) : (
    <div className={styles.emptyOffers}>
      <p>
        {loadedProducts === null
          ? 'Festive offers couldn’t load. Please try again later.'
          : 'Our festive lineup will appear here when it’s ready.'}
      </p>
      <Link
        className="mt-3 inline-block font-semibold underline"
        href={asRoute(`${pathPrefix}/products`)}
      >
        Browse all products
      </Link>
    </div>
  );
}
