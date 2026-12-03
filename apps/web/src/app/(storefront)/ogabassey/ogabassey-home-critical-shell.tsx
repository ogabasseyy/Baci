import { ACCESS_HERO_AVIF } from '@/components/storefront/ogabassey/redesign/access-hero-image';
import { AccessStyles } from '@/components/storefront/ogabassey/redesign/access-styles';
import { OGABASSEY_TITLE } from '@/config/ogabassey';
import { compactStorefrontLcpCss } from '../compact-storefront-lcp-css';
import { OGABASSEY_HOME_SECTION_CRITICAL_CSS } from './ogabassey-home-carousel-critical-css';
import { OGABASSEY_HOME_FOOTER_CHROME_CRITICAL_CSS } from './ogabassey-home-chrome-critical-css';
import { OGABASSEY_HOME_LCP_CRITICAL_CSS } from './ogabassey-home-lcp-critical-css';

const COMPACT_HOME_LCP_CRITICAL_CSS = compactStorefrontLcpCss(
  OGABASSEY_HOME_LCP_CRITICAL_CSS
);

/** Styles and document semantics only; the publication-checked Hero owns the banner. */
export function OgabasseyHomeCriticalShell() {
  return (
    <>
      <link
        rel="preload"
        as="image"
        href={ACCESS_HERO_AVIF}
        type="image/avif"
        fetchPriority="high"
      />
      <AccessStyles />
      <style href="ogabassey-home-lcp" precedence="high">
        {COMPACT_HOME_LCP_CRITICAL_CSS}
      </style>
      <style href="ogabassey-home-chrome" precedence="high">
        {OGABASSEY_HOME_FOOTER_CHROME_CRITICAL_CSS}
      </style>
      <style href="ogabassey-home-sections" precedence="high">
        {OGABASSEY_HOME_SECTION_CRITICAL_CSS}
      </style>
      <h1 className="sr-only">{OGABASSEY_TITLE}</h1>
    </>
  );
}
