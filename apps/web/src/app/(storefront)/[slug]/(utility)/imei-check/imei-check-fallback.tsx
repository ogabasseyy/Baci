import { ImeiCheckerHero } from '@/components/storefront/ogabassey/pages/imei-checker-hero';
import { OgabasseyImeiCheckerShell } from '@/components/storefront/ogabassey/pages/imei-checker-shell';

interface ImeiCheckFallbackProps {
  hideHero?: boolean;
}

export function ImeiCheckFallback({
  hideHero = false,
}: ImeiCheckFallbackProps) {
  return (
    <div role="status" aria-label="Loading IMEI checker" aria-live="polite">
      {hideHero ? null : (
        <OgabasseyImeiCheckerShell>
          <ImeiCheckerHero />
        </OgabasseyImeiCheckerShell>
      )}
    </div>
  );
}
