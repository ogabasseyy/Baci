import { santaEmailAttribution } from '@baci/shared/lib/santa-email-attribution';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { Suspense } from 'react';
import { OgabasseySantaSavingsDetails } from '@/app/(storefront)/ogabassey/ogabassey-santa-savings-details';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import { buildRequestScopedStoreUrl } from '@/lib/store-url';
import { resolveMerchantContextIdentifier } from '@/lib/storefront-route-identifier';
import { isDomainIdentifier } from '@/lib/validation';
import CategoryPage, {
  generateMetadata as generateCategoryMetadata,
} from '../(catalog)/(listing)/[category]/page';

interface PageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function asCategoryProps(props: PageProps) {
  return {
    ...props,
    params: props.params.then(({ slug }) => ({
      slug,
      category: 'santa-savings',
    })),
  };
}

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const { slug } = await props.params;
  const merchant = await getRequestScopedMerchant(slug);
  if (!merchant?.is_published || merchant.id !== OGABASSEY_MERCHANT_ID) {
    return generateCategoryMetadata(asCategoryProps(props));
  }

  return {
    title: 'Santa Savings Challenge | Ogabassey',
    description:
      'Save for your next device in the Ogabassey app this December.',
    alternates: {
      canonical: `${buildRequestScopedStoreUrl(merchant, await headers())}/santa-savings`,
    },
  };
}

async function SantaSavingsRuntime(props: PageProps) {
  const { slug } = await props.params;
  const merchant = await getRequestScopedMerchant(slug);
  if (!merchant?.is_published || merchant.id !== OGABASSEY_MERCHANT_ID) {
    return <CategoryPage {...asCategoryProps(props)} />;
  }

  const context = resolveMerchantContextIdentifier(await headers());
  const pathPrefix = context || isDomainIdentifier(slug) ? '' : `/${slug}`;
  const attribution = santaEmailAttribution(await props.searchParams);
  return (
    <OgabasseySantaSavingsDetails
      pathPrefix={pathPrefix}
      attribution={attribution}
    />
  );
}

export default function SantaSavingsPage(props: PageProps) {
  return (
    <Suspense fallback={null}>
      <SantaSavingsRuntime {...props} />
    </Suspense>
  );
}
