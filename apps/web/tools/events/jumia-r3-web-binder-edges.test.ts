import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { jumiaR3AuthorityFindings } from './jumia-r3-authority';

const route = 'apps/web/src/app/api/marketplace/jumia/categories/route.ts';
const sibling =
  'apps/web/src/app/api/marketplace/jumia/destination-preview/route.ts';
const alias = '@/lib/jumia/bind-retained-jumia-web-client';
const exactImport = `import { bindRetainedJumiaWebClient } from '${alias}';`;
const call =
  "bindRetainedJumiaWebClient(client, 'categories', request.signal);";
const check = (path: string, source: string) =>
  jumiaR3AuthorityFindings(new Map([[path, source]]));

it('does not let an unregistered route borrow the retained Web binder', () => {
  expect(check(sibling, `${exactImport}\n${call}`)).toContain(
    `${sibling}: Jumia R3 unauthorized retained Web binder import`
  );
});

it.each([
  'update',
  'stock',
  'import',
  'export',
])('rejects the former retained Web binder from the retired %s route', (operation) => {
  const retired = `apps/web/src/app/api/marketplace/jumia/products/${operation}/route.ts`;
  const source = `${exactImport}\nbindRetainedJumiaWebClient(client, 'product-${operation}', request.signal);`;

  expect(check(retired, source)).toContain(
    `${retired}: Jumia R3 unauthorized retained Web binder import`
  );
});

it('does not let a registered route borrow a different operation scope', () => {
  expect(
    check(route, `${exactImport}\n${call.replace("'categories'", "'actions'")}`)
  ).toContain(`${route}: Jumia R3 unauthorized retained Web binder use`);
});

it('refuses a dynamic capability import even from a registered route', () => {
  expect(check(route, `void import(/* ignored */ '${alias}');`)).toContain(
    `${route}: Jumia R3 unauthorized retained Web binder import`
  );
});

it('does not allow a registered route to export or forward the capability', () => {
  const source = `${exactImport}\n${call}\nexport const alias = bindRetainedJumiaWebClient;`;
  expect(check(route, source)).toContain(
    `${route}: Jumia R3 unauthorized retained Web binder use`
  );
});

it('credits the exact static edge and literal operation scope', () => {
  expect(check(route, `${exactImport}\n${call}`)).toEqual([]);
});

it('only lets the authenticated connect handler bind direct Self Authorization', () => {
  const connect = 'apps/web/src/app/api/marketplace/jumia/connect/';
  const source =
    "import { bindRetainedSelfAuthorization } from './retained-self-authorization';";
  expect(check(`${connect}post.ts`, source)).toEqual([]);
  expect(check(`${connect}sibling.ts`, source)).toContain(
    `${connect}sibling.ts: Jumia R3 unauthorized retained Self Authorization import`
  );
});

it('does not let a sibling borrow the retained discovery-claim authority', () => {
  const connect = 'apps/web/src/app/api/marketplace/jumia/connect/';
  const source =
    "import { bindRetainedDiscoveryClaim } from './retained-discovery-claim';";
  expect(
    check(`${connect}self-authorization-connect-request.ts`, source)
  ).toEqual([]);
  expect(check(`${connect}sibling.ts`, source)).toContain(
    `${connect}sibling.ts: Jumia R3 unauthorized retained discovery claim import`
  );
  expect(
    check(
      `${connect}self-authorization-connect-request.ts`,
      source.replace('./', `@/${connect.slice('apps/web/src/'.length)}`)
    )
  ).toContain(
    `${connect}self-authorization-connect-request.ts: Jumia R3 unauthorized retained discovery claim import`
  );
});

it('keeps selection recovery independent of the retained discovery binder', () => {
  const directory = 'apps/web/src/app/api/marketplace/jumia/connect/';
  const path = `${directory}self-authorization-selection-recovery.ts`;
  const source = readFileSync(
    new URL(`../../../../${path}`, import.meta.url),
    'utf8'
  );
  expect(check(path, source)).toEqual([]);
  expect(
    check(
      path,
      `${source}\nimport type { bindRetainedDiscoveryClaim } from './retained-discovery-claim';`
    )
  ).toContain(`${path}: Jumia R3 unauthorized retained discovery claim import`);
});
