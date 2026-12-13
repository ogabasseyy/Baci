import { AccessHeroIllustrationPreload } from '@/components/storefront/ogabassey/redesign/access-hero-image';
import { compactStorefrontLcpCss } from '../compact-storefront-lcp-css';
import { OGABASSEY_HOME_SECTION_CRITICAL_CSS } from './ogabassey-home-carousel-critical-css';
import { OGABASSEY_HOME_FOOTER_CHROME_CRITICAL_CSS } from './ogabassey-home-chrome-critical-css';
import { OGABASSEY_HOME_LCP_CRITICAL_CSS } from './ogabassey-home-lcp-critical-css';

const COMPACT_HOME_LCP_CRITICAL_CSS = compactStorefrontLcpCss(
  OGABASSEY_HOME_LCP_CRITICAL_CSS
);

/** Early illustration hint and critical styles (Hero owns the single document H1). */
export function OgabasseyHomeCriticalShell() {
  return (
    <>
      <AccessHeroIllustrationPreload />
      <style href="ogabassey-home-lcp" precedence="high">
        {COMPACT_HOME_LCP_CRITICAL_CSS}
      </style>
      <style href="ogabassey-home-chrome" precedence="high">
        {OGABASSEY_HOME_FOOTER_CHROME_CRITICAL_CSS}
      </style>
      <style href="ogabassey-home-sections" precedence="high">
        {OGABASSEY_HOME_SECTION_CRITICAL_CSS}
      </style>
    </>
  );
}
