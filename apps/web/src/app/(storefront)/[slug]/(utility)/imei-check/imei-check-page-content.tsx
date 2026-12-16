import { JsonLd } from '@/components/seo/json-ld';
import { OgabasseyImeiChecker } from '@/components/storefront/ogabassey/pages/imei-checker';
import { ImeiCheckerGuidance } from '@/components/storefront/ogabassey/pages/imei-checker-guidance';
import { IMEI_SERVICE_PAGES } from '@/config/imei-service-pages';
import { buildImeiCheckPageSchema } from '@/lib/storefront/build-imei-check-page-schema';
import { UtilitySponsoredBreak } from '../UtilitySponsoredBreak';

export function ImeiCheckPageContent({
  country,
  isOgabassey = false,
  merchantName,
  merchantSlug,
  omitHero = true,
  servicePageBaseUrl,
  storeBaseUrl,
}: {
  country?: string | null;
  isOgabassey?: boolean;
  merchantName?: string;
  merchantSlug?: string;
  servicePageBaseUrl?: string;
  storeBaseUrl?: string;
  omitHero?: boolean;
}) {
  const imeiSchema = storeBaseUrl
    ? buildImeiCheckPageSchema({
        merchantName: merchantName || 'Ogabassey',
        isOgabassey,
        storeBaseUrl,
        imeiCheckUrl: `${storeBaseUrl.replace(/\/+$/, '')}/imei-check`,
        country,
      })
    : null;

  return (
    <>
      {imeiSchema && <JsonLd data={imeiSchema} />}
      <OgabasseyImeiChecker omitHero={omitHero} omitShell />
      <UtilitySponsoredBreak
        className="pb-10"
        merchantSlug={merchantSlug}
        placementKey="BLOG_SIDEBAR"
        slotInstance="imei-checker"
      />
      {servicePageBaseUrl && (
        <nav aria-label="IMEI check services" className="mb-8">
          <ul className="flex flex-wrap gap-x-6 gap-y-3">
            {IMEI_SERVICE_PAGES.map(({ slug, title }) => (
              <li key={slug}>
                <a
                  className="underline underline-offset-4"
                  href={`${servicePageBaseUrl}/imei-check/${slug}`}
                >
                  {title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <ImeiCheckerGuidance />
    </>
  );
}
