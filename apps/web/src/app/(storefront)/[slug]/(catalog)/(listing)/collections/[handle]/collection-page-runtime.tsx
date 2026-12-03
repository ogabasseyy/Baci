import { notFound } from 'next/navigation';
import { ExperienceServerBoundary } from '@/components/storefront/experience/experience-server-boundary';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import { loadPublishedExperience } from '@/lib/experience/published-manifest';
import { resolveExperienceBoundary } from '@/lib/experience/route-data-revision';
import { resolveExperienceRoute } from '@/lib/experience/route-ownership';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { isValidMerchantIdentifier } from '@/lib/validation';

export interface CollectionPageProps {
  params: Promise<{ slug: string; handle: string }>;
}
export async function loadCollectionPage(
  params: CollectionPageProps['params']
) {
  const { slug, handle } = await params;
  if (!isValidMerchantIdentifier(slug) || !/^[a-z0-9-]{1,100}$/.test(handle))
    notFound();
  const merchant = await getRequestScopedMerchant(slug);
  if (!merchant) notFound();
  const manifest = await loadPublishedExperience(merchant);
  const path = `/collections/${handle}`;
  if (!manifest || !resolveExperienceRoute(manifest.routes, path)) notFound();
  const boundary = await resolveExperienceBoundary(merchant, path);
  if (!boundary) notFound();
  return { merchant, path, boundary };
}
export async function ResolvedCollectionPage({ params }: CollectionPageProps) {
  const { slug } = await params;
  if (isValidMerchantIdentifier(slug)) {
    const merchant = await getRequestScopedMerchant(slug);
    if (isStorefrontUnpublished(merchant)) {
      return null;
    }
  }
  const { merchant, path, boundary } = await loadCollectionPage(params);
  const collection = (
    <ExperienceServerBoundary
      merchant={merchant}
      path={path}
      fallback={
        <main>
          <h1>{boundary.title}</h1>
          <p>Continue with the trusted storefront.</p>
        </main>
      }
    />
  );
  return merchant.template_id === OGABASSEY_TEMPLATE_ID ? (
    <div data-ogabassey-index="collection">{collection}</div>
  ) : (
    collection
  );
}
