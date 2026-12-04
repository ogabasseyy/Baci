import { compactStorefrontLcpCss } from '@/app/(storefront)/compact-storefront-lcp-css';
import { ACCESS_HERO_STYLES } from './access-hero-styles';

const CRITICAL_CSS = compactStorefrontLcpCss(ACCESS_HERO_STYLES);

/** Inline the hero's layout so its first paint has no redesign CSS request. */
export function AccessHeroStyle() {
  return (
    <style href="ogabassey-access-hero" precedence="high">
      {CRITICAL_CSS}
    </style>
  );
}
