import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getPrerenderErrorReportingOptions } from './prerender-error-reporting';

describe('getPrerenderErrorReportingOptions', () => {
  it('keeps going after a broken page when CI asks for every error', () => {
    expect(
      getPrerenderErrorReportingOptions({ BACI_PRERENDER_REPORT_ALL: '1' })
    ).toEqual({ prerenderEarlyExit: false });
  });

  it.each([
    undefined,
    '',
    '0',
    'true',
  ])('leaves the Next.js default (stop at the first error) when the flag is %j', (flag) => {
    expect(
      getPrerenderErrorReportingOptions({ BACI_PRERENDER_REPORT_ALL: flag })
    ).toEqual({});
  });

  it('turns on only in the CI prerender script, never in the deploy build', () => {
    const packageJson = JSON.parse(
      readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')
    ) as { scripts: Record<string, string> };
    const scriptsSettingTheFlag = Object.entries(packageJson.scripts)
      .filter(([, command]) => command.includes('BACI_PRERENDER_REPORT_ALL'))
      .map(([name]) => name);

    expect(scriptsSettingTheFlag).toEqual(['build:ci:prerender']);
    expect(packageJson.scripts['build:ci:prerender']).toBe(
      'BACI_STOREFRONT_BUILD_READS=empty BACI_PRERENDER_REPORT_ALL=1 NODE_ENV=production next build --experimental-build-mode=generate'
    );
    // The stand-in database would make real stores look empty: CI only.
    const scriptsUsingEmptyDatabase = Object.entries(packageJson.scripts)
      .filter(([, command]) =>
        command.includes('BACI_STOREFRONT_BUILD_READS=empty')
      )
      .map(([name]) => name);

    expect(scriptsUsingEmptyDatabase).toEqual(['build:ci:prerender']);
  });
});
