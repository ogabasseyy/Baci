import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Image from 'next/image';
import { redirect } from 'next/navigation';
import QRCode from 'qrcode';
import { Suspense } from 'react';
import { AppStoreBadges } from '@/components/storefront/ogabassey/components/AppStoreBadges';
import { OGABASSEY_MERCHANT_ID, OGABASSEY_URL } from '@/config/ogabassey';
import {
  OGABASSEY_STOREFRONT_APP_STORE_URL,
  OGABASSEY_STOREFRONT_PLAY_STORE_URL,
} from '@/config/platform';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import CategoryPage, {
  generateMetadata as generateCategoryMetadata,
} from '../(catalog)/(listing)/[category]/page';

const downloadUrl = `${OGABASSEY_URL}/app`;

interface PageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function asCategoryProps(props: PageProps) {
  return {
    ...props,
    params: props.params.then(({ slug }) => ({ slug, category: 'app' })),
  };
}

async function isPublishedOgabassey({ params }: PageProps) {
  const { slug } = await params;
  const merchant = await getRequestScopedMerchant(slug);
  return merchant?.is_published && merchant.id === OGABASSEY_MERCHANT_ID;
}

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  if (!(await isPublishedOgabassey(props)))
    return generateCategoryMetadata(asCategoryProps(props));
  return {
    title: 'Download the Ogabassey app',
    description:
      'Get Ogabassey on iPhone or Android to shop devices, compare prices and track your orders.',
    alternates: { canonical: downloadUrl },
  };
}

async function AppDownloadRuntime(props: PageProps) {
  if (!(await isPublishedOgabassey(props)))
    return <CategoryPage {...asCategoryProps(props)} />;
  const ua = (await headers()).get('user-agent') ?? '';
  if (/\b(iPhone|iPad|iPod)\b/i.test(ua))
    redirect(OGABASSEY_STOREFRONT_APP_STORE_URL);
  if (/\bAndroid\b/i.test(ua)) redirect(OGABASSEY_STOREFRONT_PLAY_STORE_URL);

  const qr = await QRCode.toDataURL(downloadUrl, { scale: 12, margin: 4 });
  return (
    <section className="mx-auto flex max-w-4xl flex-col items-center gap-10 px-5 py-16 text-store-background-text md:flex-row md:justify-between md:py-24">
      <div className="max-w-md">
        <h1 className="text-4xl font-bold tracking-tight md:text-5xl">
          Get the Ogabassey app
        </h1>
        <p className="my-6 text-lg">
          Shop phones and laptops, compare prices and track your orders from
          your phone.
        </p>
        <AppStoreBadges />
      </div>
      <figure className="shrink-0 text-center">
        <Image
          src={qr}
          alt="Scan to download the Ogabassey app"
          unoptimized
          width={198}
          height={198}
          className="mx-auto rounded-xl border border-store-border"
        />
        <figcaption className="mt-3 text-sm">
          Scan with your phone’s camera
        </figcaption>
      </figure>
    </section>
  );
}

export default function AppPage(props: PageProps) {
  return (
    <Suspense fallback={null}>
      <AppDownloadRuntime {...props} />
    </Suspense>
  );
}
