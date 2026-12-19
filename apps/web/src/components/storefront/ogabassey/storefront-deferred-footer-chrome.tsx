'use client';

import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { BLACK_FRIDAY_PATH } from '@/config/ogabassey-black-friday';
import type { MerchantData } from '@/hooks/merchant/types';
import { useMerchantSafe } from '@/hooks/merchant/use-merchant';
import type { CategoryNavItem } from '@/lib/cached-categories';
import type { SemanticFooterLink } from './build-footer-category-links';
import { AdUnit } from './components/AdUnit';
import { DeferredChatWidget } from './components/chat/DeferredChatWidget';
import { DeferredCartSidebar } from './components/deferred-cart-sidebar';
import { Footer } from './components/Footer';

interface StorefrontDeferredFooterChromeProps {
  basePath: string;
  categoryLinks?: readonly SemanticFooterLink[];
  hideFooterAd?: boolean;
  merchant?: MerchantData;
  navigationCategories?: readonly CategoryNavItem[];
}

export function StorefrontDeferredFooterChrome({
  basePath,
  categoryLinks,
  hideFooterAd = false,
  merchant,
  navigationCategories,
}: StorefrontDeferredFooterChromeProps) {
  const merchantContext = useMerchantSafe();
  const resolvedCategories = categoryLinks
    ? undefined
    : (navigationCategories ?? merchantContext?.navigationCategories);

  return (
    <>
      {/* Placed above `<Footer />` so shoppers reaching the end of page content
          actually view the unit (lifting Active View % out of Smart Pricing
          discounts). Reserves the complete wrapper (~200px mobile / ~350px
          desktop) via min-height. An intrinsic content height would double-count the 32px padding and 1px border. */}
      {!hideFooterAd && (
        <div className="flex min-h-[200px] justify-center border-store-border border-t bg-store-background py-4 content-auto md:min-h-[350px] [contain-intrinsic-size:1400px_0px]">
          <AdUnit placementKey="FOOTER_BANNER" />
        </div>
      )}

      <Footer
        categoryLinks={categoryLinks}
        merchant={merchant}
        navigationCategories={resolvedCategories}
        storeSlug={basePath}
      />

      <DeferredCartSidebar />
      <DeferredChatWidget
        holidayCampaignHref={
          merchant?.id === OGABASSEY_MERCHANT_ID
            ? `${basePath}${BLACK_FRIDAY_PATH}#wishes`
            : undefined
        }
      />
    </>
  );
}
