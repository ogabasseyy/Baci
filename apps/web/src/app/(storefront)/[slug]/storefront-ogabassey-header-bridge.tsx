import { StorefrontChromeRuntime } from '@/components/storefront/ogabassey/storefront-chrome-runtime';
import { OgabasseyHeaderCriticalStyle } from '@/components/storefront/ogabassey/storefront-header-critical-style';
import { getOgabasseyBasePath } from '@/components/storefront/ogabassey/storefront-layout-utils';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import type { StorefrontShellSnapshot } from '@/hooks/merchant/types';

/** Renders the streamed OgaBassey header style and navigation runtime. */
export function StorefrontOgabasseyHeaderBridge({
  merchant,
  routingMode,
}: {
  merchant: StorefrontShellSnapshot['merchant'];
  routingMode: StorefrontShellSnapshot['routingMode'];
}) {
  if (merchant.template_id !== OGABASSEY_TEMPLATE_ID) {
    return null;
  }

  const basePath = getOgabasseyBasePath(merchant.slug, routingMode);

  return (
    <>
      <OgabasseyHeaderCriticalStyle />
      <StorefrontChromeRuntime
        basePath={basePath}
        merchant={merchant}
        section="header"
      />
    </>
  );
}
