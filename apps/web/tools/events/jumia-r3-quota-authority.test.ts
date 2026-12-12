import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { jumiaR3AuthorityFindings } from './jumia-r3-authority';
import { analyzeRpcSource } from './verify-event-pipeline-boundaries';

const lib = 'apps/web/src/lib/jumia';
const api = 'apps/web/src/app/api/marketplace/jumia';
const quota = `${lib}/jumia-quota-client.ts`;
const fresh = `${lib}/jumia-fresh-oauth-shops.ts`;
const callback = `${api}/callback/runtime-impl.ts`;
const mobile = `${api}/connect/exchange/route.ts`;
const destination = `${api}/destination-context/route.ts`;
const callbackRoot = `${api}/callback/route.ts`;
const dormantQuotaConsumers = [
  `${lib}/web-stock-read-transport.ts`,
  `${lib}/web-operational-shops-transport.ts`,
  `${lib}/web-stock-target-proof.ts`,
];
const reserve = 'reserveJumiaRequestSlot';
const reservationRpc = 'reserve_jumia_request_slot';
const quotaAlias = '@/lib/jumia/jumia-quota-client';
const freshAlias = '@/lib/jumia/jumia-fresh-oauth-shops';
const freshImport = `import { discoverFreshJumiaOAuthShops, isJumiaFreshOAuthShopQuotaSelected } from '${freshAlias}';`;
const quotaImport = `import { ${reserve} } from '${quotaAlias}';`;
const freshSource = `import 'server-only';
  import { ${reserve} } from './jumia-quota-client';
  export async function discoverFreshJumiaOAuthShops(deadline, signal) {
    const permit = await ${reserve}({ deadline, signal });
    if (!permit || !permit.consume()) return null;
    return [];
  }
  export function isJumiaFreshOAuthShopQuotaSelected() { return false; }`;
const destinationSource = `${quotaImport}
  import { authorizeJumiaMetadata } from '@/lib/jumia/metadata-request';
  export async function GET(request) {
    const auth = await authorizeJumiaMetadata(request, true);
    const client = auth.client;
    return client.getRetainedDestinationShops({ environment: process.env.JUMIA_ENVIRONMENT, signal: request.signal, reserveVendorSlot: ${reserve} });
  }`;
const readSource = (path: string) =>
  readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8');
const issuerSource = () => readSource(quota);

function sources(): Map<string, string> {
  return new Map([
    [quota, issuerSource()],
    [fresh, readSource(fresh)],
    [callback, readSource(callback)],
    [mobile, readSource(mobile)],
    [destination, destinationSource],
    [
      `${api}/callback/runtime.ts`,
      "import { GET as runJumiaCallbackRuntime } from './runtime-impl'; export const GET = runJumiaCallbackRuntime;",
    ],
    [
      `${api}/callback/callback-flow.ts`,
      "import { GET as runCallbackFlow } from './runtime'; export const GET = runCallbackFlow;",
    ],
    [
      `${api}/callback/handler.ts`,
      "import { GET as runJumiaCallback } from './callback-flow'; export const GET = runJumiaCallback;",
    ],
    [
      callbackRoot,
      "import { GET as handleJumiaCallback } from './handler'; export const GET = handleJumiaCallback;",
    ],
  ]);
}

it('accepts only the exact reviewed transports as new retained quota consumers', () => {
  expect(jumiaR3AuthorityFindings(sources())).toEqual([]);
});

it('accepts the quota graph from the real source files', () => {
  const files = new Map(
    [...sources().keys(), ...dormantQuotaConsumers].map((path) => [
      path,
      readSource(path),
    ])
  );
  expect(jumiaR3AuthorityFindings(files)).toEqual([]);
});

it.each(
  dormantQuotaConsumers
)('pins the dormant quota consumer at %s', (path) => {
  const source = readSource(path);
  const localImport = quotaImport.replace(quotaAlias, './jumia-quota-client');
  const findings = (mutated: string) =>
    jumiaR3AuthorityFindings(sources().set(path, mutated));
  expect(findings(source.replace(localImport, ''))).toContain(
    `${path}: Jumia R3 expected one exact static quota capability import`
  );
  expect(findings(source.replace(localImport, quotaImport))).toContain(
    `${path}: Jumia R3 unauthorized import of ${quota}`
  );
  expect(findings(`${source}\nexport { ${reserve} };`)).toContain(
    `${path}: Jumia R3 unreviewed scheduler credential source`
  );
  const sibling = path.replace(/\.ts$/, '-sibling.ts');
  expect(jumiaR3AuthorityFindings(sources().set(sibling, source))).toContain(
    `${sibling}: Jumia R3 unauthorized import of ${quota}`
  );
});

it('requires an exact quota import when the retained destination call is present', () => {
  const files = sources().set(
    destination,
    destinationSource.replace(quotaImport, '')
  );
  expect(jumiaR3AuthorityFindings(files)).toContain(
    `${destination}: Jumia R3 expected one exact static quota capability import`
  );
});

it('classifies the literal scoped quota RPC only in its exact issuer', () => {
  const source = issuerSource();
  expect(analyzeRpcSource(quota, source, true)).toEqual([]);
  expect(analyzeRpcSource(`${lib}/sibling.ts`, source, true)).toContain(
    `${lib}/sibling.ts: unclassified RPC ${reservationRpc}`
  );
  expect(
    analyzeRpcSource(
      quota,
      source.replace(`'${reservationRpc}'`, "'another_rpc'"),
      true
    )
  ).toContain(`${quota}: unclassified RPC another_rpc`);
  expect(
    analyzeRpcSource(
      quota,
      source.replace(
        "'reserve_jumia_request_slot'",
        "'reserve_jumia_request_slot' as never"
      ),
      true
    )
  ).toContain(`${quota}: forbidden asserted RPC boundary`);
});

it.each([
  [
    destination,
    `import { ${reserve} as reserve } from '${quotaAlias}';`,
    quota,
  ],
  [destination, `import { ${reserve} } from '${quotaAlias}.js';`, quota],
  [destination, `import type { ${reserve} } from '${quotaAlias}';`, quota],
  [destination, `type Quota = typeof import('${quotaAlias}');`, quota],
  [destination, `import * as quota from '${quotaAlias}';`, quota],
  [destination, `export { ${reserve} } from '${quotaAlias}';`, quota],
  [destination, `const name = '${quotaAlias}'; void import(name);`, quota],
  [destination, `const load = require; load('${quotaAlias}');`, quota],
  [
    mobile,
    freshImport.replace(
      'isJumiaFreshOAuthShopQuotaSelected',
      'type isJumiaFreshOAuthShopQuotaSelected'
    ),
    fresh,
  ],
  [mobile, freshImport.replace(freshAlias, `${freshAlias}?raw`), fresh],
  [
    callback,
    `import { discoverFreshJumiaOAuthShops } from '${freshAlias}';`,
    fresh,
  ],
  [fresh, freshSource.replace('./jumia-quota-client', quotaAlias), quota],
])('rejects noncanonical authority at %s: %s', (path, source, target) => {
  const files = sources().set(path, source);
  expect(jumiaR3AuthorityFindings(files)).toContain(
    `${path}: Jumia R3 unauthorized import of ${target}`
  );
});

it.each([
  [`${api}/destination-preview/route.ts`, quotaImport, quota],
  [`${api}/connect/exchange/sibling.ts`, freshImport, fresh],
  [`${lib}/bridge.ts`, `export * from '${freshAlias}';`, fresh],
  [
    `${lib}/bridge.ts`,
    `export type { ${reserve} } from '${quotaAlias}';`,
    quota,
  ],
  [
    `${lib}/bridge.ts`,
    "export * from '@/app/api/marketplace/jumia/callback/runtime';",
    `${api}/callback/runtime.ts`,
  ],
  [
    `${lib}/bridge.ts`,
    "export * from '@/app/api/marketplace/jumia/destination-context/route';",
    destination,
  ],
])('rejects sibling and bridge capability imports at %s: %s', (path, source, target) => {
  expect(jumiaR3AuthorityFindings(sources().set(path, source))).toContain(
    `${path}: Jumia R3 unauthorized import of ${target}`
  );
});

it('rejects a client graph through a reachable test-named bridge', () => {
  const client = 'apps/web/src/components/checkout-preview.tsx';
  const bridge = 'apps/web/src/components/bridge.test.ts';
  const files = sources().set(
    bridge,
    "export * from '@/app/api/marketplace/jumia/callback/route';"
  );
  expect(jumiaR3AuthorityFindings(files)).toEqual([]);
  files.set(client, "'use client'; import './bridge.test.js';");
  expect(jumiaR3AuthorityFindings(files)).toContain(
    `${bridge}: Jumia R3 unauthorized import of ${callbackRoot}`
  );
});

it('rejects a sibling computing the capability specifier across string fragments', () => {
  const sibling = 'apps/web/src/lib/unauthorized-loader.ts';
  const files = sources().set(
    sibling,
    "const path = '@/lib/ju' + 'mia/ju' + 'mia-fresh-oauth-shops'; void import(path);"
  );
  expect(jumiaR3AuthorityFindings(files)).toContain(
    `${sibling}: Jumia R3 unauthorized import of ${fresh}`
  );
});

it.each([
  quota,
  fresh,
  callback,
  mobile,
  destination,
])('rejects a client directive on the reviewed server edge at %s', (path) => {
  const files = sources();
  files.set(path, `'use client';\n${files.get(path)}`);
  expect(jumiaR3AuthorityFindings(files)).toContain(
    `${path}: Jumia R3 unexpected runtime entrypoint`
  );
});

it.each([
  ['forwarded as an export', `export { ${reserve} };`],
  [
    'called as a generic permit',
    `void ${reserve}({ signal: request.signal });`,
  ],
  [
    'passed to a different helper',
    `await JumiaClient.getShops({ environment, signal: request.signal, reserveVendorSlot: ${reserve} });`,
  ],
])('rejects a destination permit %s', (_title, divertedPermit) => {
  const files = sources().set(
    destination,
    `${destinationSource}\n${divertedPermit}`
  );
  expect(jumiaR3AuthorityFindings(files)).toContain(
    `${destination}: Jumia R3 unreviewed quota permit use`
  );
});

it('rejects using the fresh quota permit more than once', () => {
  const files = sources().set(
    fresh,
    freshSource.replace(
      'return [];',
      `await ${reserve}({ deadline, signal }); return [];`
    )
  );
  expect(jumiaR3AuthorityFindings(files)).toContain(
    `${fresh}: Jumia R3 unreviewed quota permit use`
  );
});

it('rejects returning the raw fresh quota permit from the transport', () => {
  const files = sources().set(
    fresh,
    freshSource.replace('return [];', 'return permit;')
  );
  expect(jumiaR3AuthorityFindings(files)).toContain(
    `${fresh}: Jumia R3 unreviewed quota permit use`
  );
});

it('keeps the browser relays limited to the existing GET pass-through', () => {
  const files = sources();
  const relay = `${api}/callback/runtime.ts`;
  files.set(
    relay,
    `${files.get(relay)} export const alternate = runJumiaCallbackRuntime;`
  );
  expect(jumiaR3AuthorityFindings(files)).toContain(
    `${relay}: Jumia R3 unreviewed export`
  );
});
