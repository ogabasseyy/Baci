import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ContentRouteLoading } from '@/app/(storefront)/[slug]/storefront-loading-ui';
import { ExperienceServerBoundary } from '@/components/storefront/experience/experience-server-boundary';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import { loadPublishedExperience } from '@/lib/experience/published-manifest';
import { resolveExperienceBoundary } from '@/lib/experience/route-data-revision';
import { resolveExperienceRoute } from '@/lib/experience/route-ownership';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { isValidMerchantIdentifier } from '@/lib/validation';

interface Props {
  params: Promise<{ slug: string; experiencePath: string[] }>;
}
async function resolve(params: Props['params']) {
  const { slug, experiencePath } = await params;
  if (!isValidMerchantIdentifier(slug) || experiencePath.length > 8) notFound();
  const merchant = await getRequestScopedMerchant(slug);
  if (!merchant) notFound();
  const manifest = await loadPublishedExperience(merchant);
  const path = `/pages/${experiencePath.join('/')}`;
  if (!manifest || !resolveExperienceRoute(manifest.routes, path)) notFound();
  const boundary = await resolveExperienceBoundary(merchant, path);
  if (!boundary) notFound();
  return { merchant, path, boundary };
}
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { boundary } = await resolve(params);
  return {
    title: boundary.title,
    alternates: { canonical: boundary.canonicalUrl },
  };
}
async function ResolvedEditorialPage({ params }: Props) {
  const { slug } = await params;
  if (isValidMerchantIdentifier(slug)) {
    const merchant = await getRequestScopedMerchant(slug);
    if (isStorefrontUnpublished(merchant)) {
      return null;
    }
  }
  const { merchant, path, boundary } = await resolve(params);
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10 text-store-background-text md:px-6 md:py-16 [&_a]:underline [&_a]:underline-offset-4 [&_article]:my-6 [&_h1]:mb-5 [&_h1]:text-4xl [&_h1]:font-bold [&_h1]:tracking-tight [&_h2]:mt-8 [&_h2]:mb-3 [&_h2]:text-2xl [&_h2]:font-semibold [&_h3]:mt-5 [&_h3]:mb-2 [&_h3]:text-xl [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-3 [&_p]:leading-relaxed [&_ul]:list-disc [&_ul]:pl-6">
      <ExperienceServerBoundary
        merchant={merchant}
        path={path}
        fallback={
          <main className="rounded-2xl border border-store-border bg-store-background-text/[0.025] p-6 md:p-8">
            <h1>{boundary.title}</h1>
            <p>This page is temporarily unavailable.</p>
          </main>
        }
      />
    </div>
  );
}

export default function EditorialPage(props: Props) {
  return (
    <Suspense fallback={<ContentRouteLoading />}>
      <ResolvedEditorialPage {...props} />
    </Suspense>
  );
}
