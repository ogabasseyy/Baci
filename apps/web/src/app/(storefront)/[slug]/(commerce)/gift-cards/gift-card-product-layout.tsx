import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { asRoute } from '@/lib/routes';
import { giftCardRedemption } from './gift-card-storefront-details';

export function GiftCardProductLayout({
  brand,
  denomination,
  image,
  catalogHref,
  children,
}: {
  brand: keyof typeof giftCardRedemption;
  denomination: number;
  image: string | null;
  catalogHref: string;
  children: ReactNode;
}) {
  const redemption = giftCardRedemption[brand];
  const title = `${brand} US $${denomination} Gift Card`;

  return (
    <article className="space-y-6">
      <nav aria-label="Breadcrumb">
        <Link
          href={asRoute(catalogHref)}
          className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold underline-offset-4 hover:underline"
        >
          <span aria-hidden="true">←</span> Gift Cards
        </Link>
      </nav>
      <div
        className={
          image
            ? 'grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)] md:items-start lg:gap-12'
            : 'mx-auto max-w-xl'
        }
      >
        {image && (
          <div className="relative aspect-[4/3] overflow-hidden rounded-2xl border border-current/15 bg-white max-md:max-h-[18rem]">
            <Image
              src={image}
              alt={title}
              fill
              sizes="(min-width: 1200px) 552px, (min-width: 768px) 50vw, 100vw"
              className="object-contain p-5 md:p-8"
              fetchPriority="high"
            />
          </div>
        )}
        <div className="space-y-6">
          <header className="space-y-3">
            <p className="text-sm font-semibold">Digital gift card</p>
            <h1 className="text-3xl font-bold leading-tight tracking-tight lg:text-4xl">
              {title}
            </h1>
            <p className="text-sm leading-relaxed">{redemption.use}</p>
          </header>
          <dl className="grid grid-cols-2 gap-4 border-y border-current/15 py-4 text-sm">
            <div>
              <dt>Account region</dt>
              <dd className="font-semibold">United States</dd>
            </div>
            <div>
              <dt>Face value</dt>
              <dd className="font-semibold">{`US $${denomination}`}</dd>
            </div>
          </dl>
          <section aria-label="Price and checkout" className="space-y-4">
            {children}
          </section>
          <div className="space-y-3 border-t border-current/15 pt-4 text-sm leading-relaxed">
            <p>
              After fulfillment, we email the redemption code and show it on
              your order page.
            </p>
            <p>
              Use your {redemption.account} to redeem.{' '}
              <a
                className="underline"
                href={redemption.link}
                target="_blank"
                rel="noopener noreferrer"
              >
                {brand} redemption instructions{' '}
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            </p>
          </div>
        </div>
      </div>
    </article>
  );
}
