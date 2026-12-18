import type { MerchantData } from '@/hooks/merchant/types';
import type { CategoryNavItem } from '@/lib/cached-categories';
import { buildFooterCategoryLinks } from './build-footer-category-links';
import {
  OgabasseyLayoutChrome,
  type OgabasseyLayoutChromeSection,
} from './storefront-layout-chrome';
import { buildSemanticFooterFallbackLinks } from './storefront-semantic-footer-links';

interface StorefrontChromeRuntimeProps {
  section: OgabasseyLayoutChromeSection;
  merchant?: MerchantData;
  basePath: string;
  /**
   * Escape hatch: forces the nav chrome hidden regardless of route.
   * When `false`/omitted, the client-side `OgabasseyLayoutChrome`
   * derives hide-state from `usePathname()` so it stays reactive
   * across client-side route changes (the `[slug]` shell is
   * persistent, so server-computed pathname state would go stale
   * after in-app navigation).
   */
  hideNavigation?: boolean;
  navigationCategories?: readonly CategoryNavItem[];
}

export function StorefrontChromeRuntime({
  section,
  merchant,
  basePath,
  hideNavigation = false,
  navigationCategories,
}: StorefrontChromeRuntimeProps) {
  const isFooter = section === 'footer';

  return (
    <OgabasseyLayoutChrome
      basePath={basePath}
      categoryFooterLinks={
        isFooter
          ? buildFooterCategoryLinks(
              navigationCategories,
              undefined,
              merchant?.id
            )
          : undefined
      }
      hideNavigation={hideNavigation}
      merchant={merchant}
      section={section}
      semanticFooterLinks={
        isFooter
          ? buildSemanticFooterFallbackLinks(basePath, merchant)
          : undefined
      }
    />
  );
}
