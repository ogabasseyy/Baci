import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { JsonLd } from '@/components/seo/json-ld';
import { OgabasseyV2Quiz } from '@/components/storefront/ogabassey/pages/quiz';
import {
  OGABASSEY_MERCHANT_ID,
  OGABASSEY_SOCIAL_IMAGE_FORMAT,
  OGABASSEY_TWITTER_HANDLE,
  OGABASSEY_URL,
} from '@/config/ogabassey';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import {
  getCachedMerchant,
  getCachedMerchantByDomain,
} from '@/lib/cached-data';
import { buildStoreUrl } from '@/lib/store-url';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import {
  isDomainIdentifier,
  isValidMerchantIdentifier,
} from '@/lib/validation';

// Entry is free and ranking is neutral. This copy is a public, indexed promise:
// describing the quiz as played "with loyalty points" advertises a purchase gate
// (points are only ever earned by buying), which is the exact consideration that
// makes a prize quiz a regulated promotional competition. Keep it purchase-free.
const QUIZ_DESCRIPTION =
  'Play the Ogabassey Super Quiz. Free to enter — no purchase needed.';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;

  if (!isValidMerchantIdentifier(slug)) {
    return {
      title: 'Store Not Found',
    };
  }

  const lookupKey = slug.toLowerCase();
  const merchant = isDomainIdentifier(slug)
    ? await getCachedMerchantByDomain(lookupKey)
    : await getCachedMerchant(lookupKey);

  if (merchant?.template_id !== OGABASSEY_TEMPLATE_ID) {
    return {
      title: 'Store Not Found',
    };
  }

  const baseUrl = buildStoreUrl(merchant);
  if (merchant.id === OGABASSEY_MERCHANT_ID && merchant.is_published) {
    const title = 'Santa’s SuperQuiz | Ogabassey';
    const description =
      'Play timed rounds in the Ogabassey app. See the prizes, leaderboard rules and how to claim a win. Free entry for ages 18+. No purchase needed.';
    const images = [
      {
        url: `${OGABASSEY_URL}/social/superquiz-v1.jpg`,
        alt: 'Santa’s SuperQuiz trophy in a Christmas hat',
        ...OGABASSEY_SOCIAL_IMAGE_FORMAT,
      },
    ];
    const url = `${baseUrl}/quiz`;
    return {
      title: { absolute: title },
      description,
      alternates: { canonical: url },
      openGraph: { title, description, images, url, type: 'website' },
      twitter: {
        title,
        description,
        images,
        card: 'summary_large_image',
        site: OGABASSEY_TWITTER_HANDLE,
      },
    };
  }

  return {
    description: QUIZ_DESCRIPTION,
    title: 'Super Quiz',
    alternates: { canonical: `${baseUrl}/quiz` },
  };
}

export default async function QuizPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  if (!isValidMerchantIdentifier(slug)) {
    notFound();
  }

  const lookupKey = slug.toLowerCase();
  const merchant = isDomainIdentifier(slug)
    ? await getCachedMerchantByDomain(lookupKey)
    : await getCachedMerchant(lookupKey);

  if (isStorefrontUnpublished(merchant)) {
    return null;
  }

  if (merchant?.template_id !== OGABASSEY_TEMPLATE_ID) {
    notFound();
  }

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    description: QUIZ_DESCRIPTION,
    name: 'Ogabassey Super Quiz',
  };

  return (
    <section aria-label="Super Quiz">
      <JsonLd data={jsonLd} />
      <OgabasseyV2Quiz merchantSlug={merchant.slug} />
    </section>
  );
}
