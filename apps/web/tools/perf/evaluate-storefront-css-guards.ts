import {
  type RouteCssGuardBudget,
  type RouteCssGuardEvaluation,
  STOREFRONT_CWV_GUARD_BUDGETS,
  type StorefrontCwvGuardRoute,
} from './storefront-cwv-guard-budgets';
import {
  buildStorefrontCssGuardInput,
  extractHeadSection,
  hasBooleanAttribute,
} from './storefront-cwv-html-utils';

/** Evaluates route render-blocking stylesheet counts and route-scoped critical CSS locks. */
export function evaluateRouteCssGuard(
  input: {
    brandAuthoritySource?: string;
    criticalCss?: string;
    html?: string;
    listingLayoutSource?: string;
    route: StorefrontCwvGuardRoute;
    stylesheetCount?: number;
  },
  budget: RouteCssGuardBudget = STOREFRONT_CWV_GUARD_BUDGETS.css
): RouteCssGuardEvaluation {
  const failures: string[] = [];
  if (input.stylesheetCount === undefined && input.html === undefined) {
    failures.push(
      `Route "${input.route}" CSS check requires stylesheetCount or html`
    );
  }
  const headHtml = input.html ? extractHeadSection(input.html) : '';
  const stylesheetCount =
    input.stylesheetCount ??
    [...headHtml.matchAll(/<link\b[^>]*>/gi)]
      .map((m) => m[0])
      .filter(
        (t) =>
          /\brel=["']stylesheet["']/i.test(t) &&
          !hasBooleanAttribute(t, 'disabled') &&
          !/\bmedia=["']print["']/i.test(t)
      ).length;
  const maxAllowed = budget.maxRenderBlockingStylesheets[input.route];
  if (stylesheetCount > maxAllowed) {
    failures.push(
      `Route "${input.route}" render-blocking stylesheet count ${stylesheetCount} exceeds budget ${maxAllowed}`
    );
  }
  const checksFooterLock =
    input.criticalCss !== undefined ||
    input.route === 'home' ||
    input.route === 'category' ||
    input.route === 'brandHub';
  if (
    budget.requireFooterLockInCriticalCss &&
    checksFooterLock &&
    !/\.ogabassey-mobile-footer\s*\{[^}]*position:\s*fixed/i.test(
      input.criticalCss ?? ''
    )
  ) {
    failures.push(
      'Critical inline CSS is missing .ogabassey-mobile-footer { position: fixed } lock'
    );
  }
  const isListing = input.route === 'category' || input.route === 'brandHub';
  if (
    budget.forbidListingFullStyleLoader &&
    isListing &&
    (!input.listingLayoutSource ||
      input.listingLayoutSource.includes('StorefrontFullStyleLoader'))
  ) {
    failures.push(
      '(listing)/layout.tsx still references StorefrontFullStyleLoader'
    );
  }
  if (
    budget.requireAuthorityHubLcpCopyLock &&
    input.route === 'brandHub' &&
    !(input.brandAuthoritySource ?? '').includes(
      'data-cwv-lcp-copy="authority-hub"'
    )
  ) {
    failures.push(
      'BrandAuthorityPageContent is missing data-cwv-lcp-copy="authority-hub"'
    );
  }
  return { failures, passed: failures.length === 0, stylesheetCount };
}

/** Evaluates all 5 storefront routes against real source files in `apps/web/src`. */
export function evaluateStorefrontSourceCssGuards(
  webSrcDir: string,
  criticalCss: string,
  budget: RouteCssGuardBudget = STOREFRONT_CWV_GUARD_BUDGETS.css
): Record<StorefrontCwvGuardRoute, RouteCssGuardEvaluation> {
  const evalRoute = (route: StorefrontCwvGuardRoute): RouteCssGuardEvaluation =>
    evaluateRouteCssGuard(
      buildStorefrontCssGuardInput(route, webSrcDir, criticalCss),
      budget
    );
  return {
    blogPost: evalRoute('blogPost'),
    brandHub: evalRoute('brandHub'),
    category: evalRoute('category'),
    home: evalRoute('home'),
    pdp: evalRoute('pdp'),
  };
}
