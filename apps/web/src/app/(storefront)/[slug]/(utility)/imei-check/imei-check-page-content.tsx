import { OgabasseyImeiChecker } from '@/components/storefront/ogabassey/pages/imei-checker';
import { IMEI_SERVICE_PAGES } from '@/config/imei-service-pages';
import { UtilitySponsoredBreak } from '../UtilitySponsoredBreak';

export function ImeiCheckPageContent({
  merchantSlug,
  omitHero = true,
  servicePageBaseUrl,
}: {
  merchantSlug?: string;
  servicePageBaseUrl?: string;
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
      <section className="pb-20">
        <div className="rounded-2xl border border-store-border bg-store-background-text/5 p-6 shadow-sm md:p-8">
          <h2 className="text-xl font-bold text-store-background-text">
            What to confirm before running an IMEI check
          </h2>
          <div className="mt-3 space-y-3 text-sm leading-6 text-store-background-text/70 md:text-base md:leading-7">
            <p>
              An IMEI check helps verify a phone identity before purchase,
              repair, swap or resale. One check can save you from losing NGN
              500,000+ on a stolen, iCloud-locked, or refurbished &quot;brand
              new&quot; phone. Use the exact IMEI from the device settings, SIM
              tray, retail box or dial screen, and compare the reported model
              with the phone you are inspecting.
            </p>
            <p>
              For used and open-box phones, confirm network status, carrier
              locks, model region, warranty signals and blacklist indicators
              before paying. A clean report is one part of due diligence; also
              inspect the screen, battery, Face ID or fingerprint sensor,
              cameras, charging port and proof of ownership.
            </p>
          </div>
        </div>
      </section>
    </>
  );
}
