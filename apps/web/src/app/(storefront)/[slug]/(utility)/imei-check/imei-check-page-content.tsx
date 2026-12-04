import { OgabasseyImeiChecker } from '@/components/storefront/ogabassey/pages/imei-checker';
import { ImeiCheckerGuidance } from '@/components/storefront/ogabassey/pages/imei-checker-guidance';
import { UtilitySponsoredBreak } from '../UtilitySponsoredBreak';

export function ImeiCheckPageContent({
  merchantSlug,
  omitHero = true,
}: {
  merchantSlug?: string;
  omitHero?: boolean;
}) {
  return (
    <>
      <OgabasseyImeiChecker omitHero={omitHero} omitShell />
      <UtilitySponsoredBreak
        className="pb-10"
        merchantSlug={merchantSlug}
        placementKey="BLOG_SIDEBAR"
        slotInstance="imei-checker"
      />
      <ImeiCheckerGuidance />
    </>
  );
}
