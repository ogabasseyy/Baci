import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { jumiaR3AuthorityFindings } from './jumia-r3-authority';

const api = 'apps/web/src/app/api/marketplace/jumia';
const browser = `${api}/callback/runtime-impl.ts`;
const mobile = `${api}/connect/exchange/route.ts`;
const fresh = 'apps/web/src/lib/jumia/jumia-fresh-oauth-shops.ts';
const freshImport =
  "import { discoverFreshJumiaOAuthShops, isJumiaFreshOAuthShopQuotaSelected } from '@/lib/jumia/jumia-fresh-oauth-shops';";
const readSource = (path: string) =>
  readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8');

it.each([
  [browser, 'GET'],
  [mobile, 'POST'],
])('rejects an empty handler behind the canonical Q1 edge (%s)', (path, method) => {
  const source = `${freshImport} export async function ${method}() {}`;
  expect(jumiaR3AuthorityFindings(new Map([[path, source]]))).toContain(
    `${path}: Jumia R3 unreviewed OAuth quota flow`
  );
});

it.each([
  [
    browser,
    "!hasPermission(callbackAccess, 'integrations', 'manage')",
    'false',
  ],
  [mobile, 'if (!ticketClaimed)', 'if (false)'],
  [browser, 'if (environment !== undefined) {', 'if (true) {'],
  [
    mobile,
    'const quotaSelected = isJumiaFreshOAuthShopQuotaSelected();',
    'const quotaSelected = true;',
  ],
])('rejects a changed auth or selection gate at %s: %s', (path, before, after) => {
  const source = readSource(path);
  expect(source).toContain(before);
  const files = new Map([
    [fresh, readSource(fresh)],
    [path, source.replace(before, after)],
  ]);
  expect(jumiaR3AuthorityFindings(files)).toContain(
    `${path}: Jumia R3 unreviewed OAuth quota flow`
  );
});

it('does not silently permit the reviewed handlers without the fresh transport', () => {
  const files = new Map([
    [browser, readSource(browser)],
    [mobile, readSource(mobile)],
  ]);
  expect(jumiaR3AuthorityFindings(files)).toEqual(
    expect.arrayContaining([
      `${browser}: Jumia R3 fresh quota transport is missing`,
      `${mobile}: Jumia R3 fresh quota transport is missing`,
    ])
  );
});

it('rejects registering the callback runtime as an independent server action', () => {
  const files = new Map([
    [fresh, readSource(fresh)],
    [browser, `'use server';\n${readSource(browser)}`],
  ]);
  expect(jumiaR3AuthorityFindings(files)).toContain(
    `${browser}: Jumia R3 unexpected runtime entrypoint`
  );
});
