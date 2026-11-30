import type { NextConfig } from 'next';

/**
 * CI renders every page offline (`build:ci:prerender`) so prerender errors fail
 * the pull request instead of the publish. That pass lists every broken page in
 * one run; deploy builds keep the Next.js default and stop at the first.
 */
export function getPrerenderErrorReportingOptions(
  env: Record<string, string | undefined> = process.env
): Pick<NonNullable<NextConfig['experimental']>, 'prerenderEarlyExit'> {
  return env.BACI_PRERENDER_REPORT_ALL === '1'
    ? { prerenderEarlyExit: false }
    : {};
}
