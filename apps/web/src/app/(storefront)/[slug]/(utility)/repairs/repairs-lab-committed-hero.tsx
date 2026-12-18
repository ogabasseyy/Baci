import { RepairsLabHero } from '@/components/storefront/ogabassey/pages/repairs-lab-hero';
import { repairsPageStyles } from '@/components/storefront/ogabassey/pages/repairs-page-styles';
import { isDomainIdentifier } from '@/lib/validation';
import { isOgabasseyStaticTenant } from '../../ogabassey-static-params';

/**
 * Committed repairs LCP hero. Awaits `params` only so other merchants never
 * see OgaBassey lab claims before tenant resolution.
 */
export async function RepairsLabCommittedHero({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  if (!isOgabasseyStaticTenant(slug)) {
    return null;
  }

  const basePath = isDomainIdentifier(slug) ? '' : `/${slug}`;

  return (
    <div className="ogabassey-repairs-surface pt-4 text-store-background-text md:pt-8">
      <style href="ogabassey-repairs-design" precedence="default">
        {repairsPageStyles}
      </style>
      <div className="w-full px-4 md:px-6">
        <RepairsLabHero
          repairHref={`${basePath}/repair`}
          swapHref={`${basePath}/swap`}
          serviceLabel="Ogabassey Repair Service"
        />
      </div>
    </div>
  );
}
