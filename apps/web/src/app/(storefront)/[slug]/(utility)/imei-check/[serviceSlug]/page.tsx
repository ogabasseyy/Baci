import { IMEI_SERVICE_TIERS } from '@baci/shared/imei';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { JsonLd } from '@/components/seo/json-ld';
import { OgabasseyImeiCheckerShell } from '@/components/storefront/ogabassey/pages/imei-checker-shell';
import { hasImeiServicePages } from '@/config/has-imei-service-pages';
import { IMEI_SERVICE_PAGES } from '@/config/imei-service-pages';
import {
  getCachedMerchant,
  getCachedMerchantByDomain,
} from '@/lib/cached-data';
import { generateBreadcrumbSchema } from '@/lib/seo-utils';
import { buildStoreUrl } from '@/lib/store-url';
import { resolveStorefrontSeoTitleSeparator } from '@/lib/storefront-brand-settings';
import { buildStorefrontMetadataTitle } from '@/lib/storefront-metadata-title';
import { getStorefrontOpenGraphImages } from '@/lib/storefront-social-images';
import { buildStorefrontTwitterMetadata } from '@/lib/storefront-twitter-metadata';
import {
  isDomainIdentifier,
  isValidMerchantIdentifier,
} from '@/lib/validation';
import { getOgabasseyStaticParams } from '../../../ogabassey-static-params';

type PageProps = {
  params: Promise<{ slug: string; serviceSlug: string }>;
};

export function generateStaticParams() {
  return getOgabasseyStaticParams().flatMap(({ slug }) =>
    IMEI_SERVICE_PAGES.map(({ slug: serviceSlug }) => ({ slug, serviceSlug }))
  );
}

async function resolveServicePage({ params }: PageProps) {
  const { slug, serviceSlug } = await params;
  const service = IMEI_SERVICE_PAGES.find(
    (entry) => entry.slug === serviceSlug
  );
  if (!service || !isValidMerchantIdentifier(slug)) notFound();

  const identifier = slug.toLowerCase();
  const merchant = isDomainIdentifier(identifier)
    ? await getCachedMerchantByDomain(identifier)
    : await getCachedMerchant(identifier);
  if (!merchant || !hasImeiServicePages(merchant)) {
    notFound();
  }

  const storeUrl = buildStoreUrl(merchant);
  const checkerUrl = `${storeUrl}/imei-check`;
  const url = `${checkerUrl}/${service.slug}`;
  return { merchant, service, storeUrl, checkerUrl, url };
}

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const { merchant, service, storeUrl, url } = await resolveServicePage(props);
  const { metadataTitle, title } = buildStorefrontMetadataTitle({
    title: service.title,
    separator: resolveStorefrontSeoTitleSeparator(merchant),
    suffix: merchant.business_name,
    fallback: service.title,
  });
  const socialMedia = merchant.social_media as Record<
    string,
    string | null | undefined
  > | null;

  return {
    title: metadataTitle,
    description: service.description,
    alternates: { canonical: url },
    openGraph: {
      title,
      description: service.description,
      url,
      type: 'website',
      siteName: merchant.business_name,
      images: getStorefrontOpenGraphImages(storeUrl, title, merchant.logo_url),
    },
    twitter: buildStorefrontTwitterMetadata({
      baseUrl: storeUrl,
      businessName: merchant.business_name,
      description: service.description,
      images: [merchant.logo_url],
      socialMedia,
      title,
    }),
  };
}

export default async function ImeiServicePage(props: PageProps) {
  const { merchant, service, storeUrl, checkerUrl, url } =
    await resolveServicePage(props);
  const { price } = IMEI_SERVICE_TIERS[service.tier];
  const merchantName = merchant.business_name || 'Ogabassey';
  const breadcrumbs = generateBreadcrumbSchema([
    { name: merchantName, url: storeUrl },
    { name: 'IMEI Checker', url: checkerUrl },
    { name: service.title, url },
  ]);

  return (
    <OgabasseyImeiCheckerShell>
      <JsonLd data={breadcrumbs} />
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'Service',
          name: service.title,
          description: service.description,
          serviceType: service.title,
          url,
          provider: {
            '@type': 'Organization',
            name: merchantName,
            url: storeUrl,
          },
        }}
      />
      <article className="mx-auto max-w-2xl space-y-8 py-8 md:py-12">
        <nav aria-label="Breadcrumb" className="text-sm">
          <a className="underline underline-offset-4" href={checkerUrl}>
            IMEI Checker
          </a>
        </nav>
        <header className="space-y-4">
          <h1 className="text-3xl font-bold md:text-5xl">{service.title}</h1>
          <p className="text-lg leading-relaxed">{service.description}</p>
          <p className="text-2xl font-semibold">
            ₦{price.toLocaleString('en-NG')}
          </p>
          <a
            className="inline-flex min-h-11 items-center rounded-lg border border-current px-5 font-semibold underline-offset-4 hover:underline"
            href={`${checkerUrl}#${service.slug}`}
          >
            Open IMEI checker
          </a>
          <p className="text-sm leading-relaxed">
            The checker confirms current availability before payment. If this
            check is temporarily unavailable, you can choose another check or
            try again later.
          </p>
        </header>
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">What the report shows</h2>
          <p className="leading-relaxed">{service.result}</p>
          <p className="leading-relaxed">{service.limitation}</p>
        </section>
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">How to run the check</h2>
          <ol className="list-decimal space-y-2 pl-5">
            <li>
              Dial *#06# or open the device settings to find the 15-digit IMEI.
            </li>
            <li>
              Open the checker and enter the IMEI. Sign in to continue with
              payment.
            </li>
            <li>
              Review the report and compare it with the device before buying.
            </li>
          </ol>
        </section>
        <nav aria-label="Other IMEI checks">
          <ul className="space-y-2">
            {IMEI_SERVICE_PAGES.filter(({ slug }) => slug !== service.slug).map(
              (other) => (
                <li key={other.slug}>
                  <a
                    className="underline underline-offset-4"
                    href={`${checkerUrl}/${other.slug}`}
                  >
                    {other.title}
                  </a>
                </li>
              )
            )}
          </ul>
        </nav>
      </article>
    </OgabasseyImeiCheckerShell>
  );
}
