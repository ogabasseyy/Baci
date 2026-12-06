import { describe, expect, it } from 'vitest';
import { evaluateRouteCssGuard } from './evaluate-storefront-css-guards';
import { STOREFRONT_CWV_GUARD_BUDGETS } from './storefront-cwv-guard-budgets';

describe('evaluateRouteCssGuard', () => {
  it('passes when stylesheet count, footer lock, and listing layout constraints hold', () => {
    const result = evaluateRouteCssGuard({
      criticalCss: '.ogabassey-mobile-footer { position: fixed; }',
      html: '<html><head><link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/p.css" media="print"></head><body></body></html>',
      listingLayoutSource: 'export default function Layout() {}',
      route: 'category',
    });

    expect(result).toEqual({
      failures: [],
      passed: true,
      stylesheetCount: 1,
    });
  });

  it('reports missing inputs, excessive stylesheets, missing footer lock, and forbidden loader', () => {
    const result = evaluateRouteCssGuard(
      {
        brandAuthoritySource: '<div>Missing copy marker</div>',
        criticalCss: '.other { display: block; }',
        listingLayoutSource: 'StorefrontFullStyleLoader',
        route: 'brandHub',
      },
      {
        ...STOREFRONT_CWV_GUARD_BUDGETS.css,
        requireAuthorityHubLcpCopyLock: true,
        requireFooterLockInCriticalCss: true,
      }
    );

    expect(result.passed).toBe(false);
    expect(result.failures).toEqual([
      'Route "brandHub" CSS check requires stylesheetCount or html',
      'Critical inline CSS is missing .ogabassey-mobile-footer { position: fixed } lock',
      '(listing)/layout.tsx still references StorefrontFullStyleLoader',
      'BrandAuthorityPageContent is missing data-cwv-lcp-copy="authority-hub"',
    ]);
  });
});
