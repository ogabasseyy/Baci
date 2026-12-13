import { AUTHORITY_HUB_LCP_CSS } from './authority-hub-lcp-css';
import { BLOG_LISTING_LCP_CSS } from './blog-listing-lcp-css';
import { BLOG_POST_LCP_CSS } from './blog-post-lcp-css';
import { compactStorefrontLcpCss } from './compact-storefront-lcp-css';
import { OGABASSEY_DARK_MODE_LCP_CSS } from './ogabassey-dark-mode-lcp-css';
import { REPAIR_BOOKING_LCP_CSS } from './repair-booking-lcp-css';

/**
 * Shared first-paint LCP copy CSS injected via StorefrontLcpCopyStyle. Keep
 * this a TS string so Next does not emit a render-blocking stylesheet request
 * on Slow-4G (the former .css import cost ~300ms wasted). Route-only slices
 * live in their respective route layouts.
 */
export const STOREFRONT_SHARED_LCP_COPY_CSS = compactStorefrontLcpCss(`
/*
  Lock committed LCP copy to the Inter fallback face so Slow-4G LCP does not
  wait on the 48KB latin Inter file (font-display:swap still made the webfont
  LCP-critical while body used --font-sans). Sizes match the Tailwind utilities
  those nodes already use, so later sheets do not restyle the LCP element.
*/

html:has([data-storefront-shell]) body {
  margin: 0;
}

@layer base {
  html:has([data-storefront-shell]) p {
    margin: 0;
  }
}

html:has([data-storefront-shell]),
html:has([data-storefront-shell]) *,
html:has([data-storefront-shell]) *::before,
html:has([data-storefront-shell]) *::after {
  box-sizing: border-box;
}

[data-cwv-lcp-fold] {
  min-height: 100svh;
}

/* Keep the checker and compare hub visible beneath their headings, not a viewport of blank space. */
[data-imei-lcp-hero] [data-cwv-lcp-fold],
[data-compare-hub-chrome] [data-cwv-lcp-fold],
[data-compare-hub-intro] [data-cwv-lcp-fold] {
  min-height: 0;
}

[data-cwv-lcp-copy] {
  font-family: "Inter Fallback", Arial, Helvetica, sans-serif !important;
  letter-spacing: normal !important;
}

[data-cwv-lcp-copy="home"] {
  font-size: 1.65rem !important;
  font-weight: 800 !important;
  line-height: 1.05 !important;
  margin: 0 !important;
}

[data-cwv-lcp-copy="blog"] {
  font-size: 1.875rem !important;
  font-weight: 900 !important;
  line-height: 1 !important;
  margin: 0 0 1rem !important;
}

[data-cwv-lcp-copy="compare"] {
  color: var(--store-background-text, #111827) !important;
  font-size: 1.875rem !important;
  font-weight: 700 !important;
  line-height: 2.25rem !important;
  margin: 0 !important;
}

[data-cwv-lcp-copy="imei"] {
  color: var(--store-background-text, #111827) !important;
  font-size: 1.875rem !important;
  font-weight: 800 !important;
  line-height: 2.25rem !important;
  margin: 0 0 1rem !important;
  text-align: center;
}

[data-cwv-lcp-copy="repairs"] {
  font-size: 1.875rem !important;
  font-weight: 800 !important;
  line-height: 2.25rem !important;
  margin: 0 0 1rem !important;
}

@media (min-width: 768px) {
  [data-cwv-lcp-copy="blog"],
  .ogabassey-blog-featured-story__title {
    font-size: 3rem !important;
  }

  [data-cwv-lcp-copy="compare"] {
    font-size: 2.25rem !important;
    line-height: 2.5rem !important;
  }

  [data-cwv-lcp-copy="imei"],
  [data-cwv-lcp-copy="repairs"] {
    font-size: 3rem !important;
    line-height: 1 !important;
  }
}

@media (min-width: 1024px) {
  [data-cwv-lcp-copy="blog"],
  .ogabassey-blog-featured-story__title {
    font-size: 3.75rem !important;
  }
}

[data-cwv-lcp-support] {
  font-family: "Inter Fallback", Arial, Helvetica, sans-serif !important;
  font-size: 0.875rem !important;
  font-weight: 400 !important;
  line-height: 1.5 !important;
  max-width: 36rem;
}

${OGABASSEY_DARK_MODE_LCP_CSS}

/*
  Reserve viewport height on the pending Suspense fallback so the footer stays
  below the fold while blog posts stream in, then disappears once resolved.
*/
[aria-label="Loading blog posts"] {
  min-height: 100svh;
}

/*
  storefront-core.css (and Tailwind .sr-only) is deferred until first input.
  Without this, streamed headings like Hero's h1.sr-only stay in normal flow
  and steal Slow-4G LCP from committed copy. Scope to h1 so utilities such as
  sr-only sm:not-sr-only can still unhide breadcrumb labels after the full
  sheet loads.
*/
h1.sr-only {
  border-width: 0 !important;
  clip-path: inset(50%) !important;
  height: 1px !important;
  margin: -1px !important;
  overflow: hidden !important;
  padding: 0 !important;
  position: absolute !important;
  white-space: nowrap !important;
  width: 1px !important;
}

/*
  Filtered blog listings, completed IMEI reports, and a real compare
  category page emit these markers after resume. Keep the hide rules on the
  first-paint sheet so they do not wait on StorefrontBlogStyleLoader / first
  input.
*/
body:has([data-blog-listing-filtered]) [data-blog-lcp-hero] {
  display: none;
}

body:has([data-blog-lcp-hero]) [data-blog-featured-skeleton] {
  display: none;
}

body:has([data-imei-result]) [data-imei-lcp-hero] {
  display: none;
}

body:has([data-compare-category-page]) [data-compare-hub-chrome] {
  display: none;
}

body:has([data-compare-hub-intro-resolved]) [data-compare-hub-intro-pending] {
  display: none;
}

/*
  PPR static-shell hide/positioning (matches storefront-core.css).
*/
.storefront-ppr-static-shell,
.storefront-ppr-static-shell__content {
  display: contents;
}

.storefront-ppr-static-shell__content ~ .storefront-ppr-static-shell__fallback {
  display: none;
}

@supports selector(:has(*)) {
  .storefront-ppr-static-shell {
    display: block;
    min-height: 100vh;
    position: relative;
  }

  .storefront-ppr-static-shell__content {
    display: contents;
  }

  .storefront-ppr-static-shell > .storefront-ppr-static-shell__fallback {
    inset: 0 auto auto 0;
    pointer-events: none;
    position: absolute;
    width: 100%;
    z-index: 1;
  }

  .storefront-ppr-static-shell__content
    ~ .storefront-ppr-static-shell__fallback {
    display: block;
  }

  .storefront-ppr-static-shell__content:has(
      .ogabassey-storefront-shell,
      #main-content,
      main,
      section,
      [role="status"],
      .storefront-route-body > *
    )
    ~ .storefront-ppr-static-shell__fallback {
    display: none;
  }

  .storefront-route-body:not(:has(> :not(template, script, style, link))) { min-height: 100dvh; }
  :where(.storefront-ppr-static-shell.storefront-variant-ogabassey, .storefront-ppr-static-shell:has(.storefront-variant-ogabassey, .ogabassey-storefront-shell, [data-ogabassey-index]))
    .storefront-header-slot:not([data-hide-navigation="true"]):not(:has(header, nav)) { min-height: 121px; }
  @media (min-width: 768px) {
    :where(.storefront-ppr-static-shell.storefront-variant-ogabassey, .storefront-ppr-static-shell:has(.storefront-variant-ogabassey, .ogabassey-storefront-shell, [data-ogabassey-index]))
      .storefront-header-slot:not([data-hide-navigation="true"]):not(:has(header, nav)) { min-height: 128px; }
  }

  .storefront-ppr-static-shell:has(
      [data-ogabassey-home-lcp-shell],
      [data-ogabassey-home-hero-reserve-fallback],
      [data-blog-lcp-hero]
    )
    .storefront-header-slot:not([data-hide-navigation="true"]):not(
      :has(header, nav)
    ) {
    background: var(--storefront-shell-background, #0f0f0f);
    min-height: 132px;
  }

  @media (min-width: 768px) {
    .storefront-ppr-static-shell:has(
        [data-ogabassey-home-lcp-shell],
        [data-ogabassey-home-hero-reserve-fallback],
        [data-blog-lcp-hero]
      )
      .storefront-header-slot:not([data-hide-navigation="true"]):not(
        :has(header, nav)
      ) {
      min-height: 128px;
    }
  }

  /* Both product navbar layouts total 7.5rem plus their bottom border. */
  .storefront-ppr-static-shell:has([data-ogabassey-pdp-critical-shell])
    .storefront-header-slot:not([data-hide-navigation="true"]):not(:has(header, nav)) {
    background: var(--storefront-shell-background, #0f0f0f);
  }

  .storefront-ppr-static-shell:has([data-ogabassey-pdp-critical-shell])
    :is(.storefront-header-slot:not([data-hide-navigation="true"]):not(:has(header, nav)), .ogabassey-header-chrome-loading) {
    min-height: calc(7.5rem + 1px);
  }

  /* Dissolve the slot box once the header streams so sticky navbars travel the full shell height. */
  .storefront-header-slot:has(header, nav) {
    display: contents;
  }

  body:has([data-storefront-unpublished-gate]) .storefront-header-slot,
  body:has([data-storefront-unpublished-gate]) .storefront-route-body,
  body:has([data-storefront-unpublished-gate]) .ogabassey-storefront-main,
  body:has([data-storefront-unpublished-gate]) .storefront-footer-slot,
  body:has([data-storefront-unpublished-gate]) .storefront-ppr-static-shell__fallback {
    display: none;
  }
}
`);

/**
 * Full combined LCP copy CSS contract (shared + route-scoped slices) preserved
 * for repository CSS guard and partition test suites.
 */
export const STOREFRONT_LCP_COPY_CSS = [
  STOREFRONT_SHARED_LCP_COPY_CSS,
  REPAIR_BOOKING_LCP_CSS,
  AUTHORITY_HUB_LCP_CSS,
  BLOG_LISTING_LCP_CSS,
  BLOG_POST_LCP_CSS,
].join('\n');
