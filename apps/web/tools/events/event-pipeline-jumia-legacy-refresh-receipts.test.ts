import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { eventPipelineJumiaGraphReceipts } from './event-pipeline-jumia-graph-receipts';
import { eventPipelineJumiaLegacyRefreshReceipts } from './event-pipeline-jumia-legacy-refresh-receipts';
import { eventPipelineJumiaWebMeterReceipts } from './event-pipeline-jumia-web-meter-receipts';
import { eventPipelineStaticModuleGraph } from './event-pipeline-static-module-graph';

const web = 'apps/web/src';
const api = `${web}/app/api/marketplace/jumia/`;
const lib = `${web}/lib/jumia/`;
const env = `${web}/env.ts`;
const browser = [
  'callback/route.ts',
  'callback/handler.ts',
  'callback/callback-flow.ts',
  'callback/runtime.ts',
  'callback/runtime-impl.ts',
  'callback/oauth-persistence.ts',
].map((path) => `${api}${path}`);
const destination = `${api}destination-context/route.ts`;
const metadata = `${lib}metadata-request.ts`;
const persistence = `${lib}jumia-client-token-persistence.ts`;
const rotation = `${lib}jumia-client-token-rotation.ts`;
const lease = `${lib}jumia-authorization-refresh-lease.ts`;
const signer = `${web}/lib/agentic/jwt-signing-material.ts`;
const tail = [
  `${lib}load-jumia-authorization-grant.ts`,
  `${lib}jumia-credential-loader-client.ts`,
  `${web}/lib/supabase/scoped-jwt.ts`,
  signer,
  env,
];
const refreshPaths = [
  ...[0, 1, 2, 3, 4].map((index) => browser.slice(index)),
  [
    `${api}connect/exchange/route.ts`,
    `${api}connect/exchange/discover-jumia-oauth-shops.ts`,
  ],
  [destination, metadata],
].flatMap((prefix) =>
  [[lease], [rotation, lease], [rotation]].map((branch) => [
    ...prefix,
    `${lib}client.ts`,
    persistence,
    ...branch,
    ...tail,
  ])
);

const readSource = (path: string) =>
  readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8');
const readFiles = (paths: readonly string[]) =>
  new Map(paths.map((path) => [path, readSource(path)]));

it('retains no metering or credential-refresh receipt for retired product import', () => {
  const retired = `${api}products/import/route.ts`;
  expect(
    eventPipelineJumiaWebMeterReceipts.signerPrefixes.flat()
  ).not.toContain(retired);
  expect(eventPipelineJumiaWebMeterReceipts.pins.has(retired)).toBe(false);
  expect(eventPipelineJumiaLegacyRefreshReceipts.paths.flat()).not.toContain(
    retired
  );
});

it.each(
  refreshPaths.map((path) => ({
    root: path[0] ?? '',
    branch: path
      .slice(path.indexOf(persistence) + 1, path.indexOf(tail[0] ?? ''))
      .map((part) => part.slice(lib.length))
      .join(' -> '),
    path,
  }))
)('credits the exact pre-existing $root refresh branch through $branch', ({
  root,
  path,
}) => {
  const sources = readFiles(path);
  const graph = eventPipelineStaticModuleGraph.create(sources);
  for (let i = 1; i < path.length; i++)
    expect(graph.moduleDependencies(root, path[i - 1] ?? '')).toContain(
      path[i]
    );
  expect(eventPipelineJumiaGraphReceipts.permits(path, sources)).toBe(true);
});

function destinationRefreshPath(): string[] {
  const path = refreshPaths.find(
    (entry) =>
      entry[0] === destination &&
      entry.includes(rotation) &&
      entry.includes(lease)
  );
  if (!path) throw new Error('Expected reviewed destination refresh fixture');
  return path;
}

it('does not credit an altered legacy refresh lease file', () => {
  const path = destinationRefreshPath();
  const sources = readFiles(path).set(
    lease,
    `${readSource(lease)}\nexport const unrelated = process.env.SUPABASE_SERVICE_ROLE_KEY;`
  );
  expect(eventPipelineJumiaGraphReceipts.permits(path, sources)).toBe(false);
});

it('does not let a sibling route borrow the exact unchanged legacy refresh tail', () => {
  const path = destinationRefreshPath();
  const sibling = `${api}destination-preview/route.ts`;
  const sources = readFiles(path).set(
    sibling,
    "import { authorizeJumiaMetadata } from '@/lib/jumia/metadata-request';"
  );
  expect(
    eventPipelineJumiaGraphReceipts.permits(
      [sibling, ...path.slice(1)],
      sources
    )
  ).toBe(false);
});

it('does not credit an inherited path with an extra terminal env credential', () => {
  const path = destinationRefreshPath();
  const source = readSource(signer).replace(
    'getSupabaseJwtSecret,',
    'getSupabaseJwtSecret, getSupabaseServiceRoleKey,'
  );
  const sources = readFiles(path).set(signer, source);
  expect(eventPipelineJumiaGraphReceipts.permits(path, sources)).toBe(false);
});

it('does not treat the unchanged legacy refresh arms as new diverging destination authority', () => {
  const sources = readFiles([
    ...new Set(refreshPaths.filter(([root]) => root === destination).flat()),
    `${lib}jumia-quota-client.ts`,
  ]);
  const graph = eventPipelineStaticModuleGraph.create(sources);
  expect(
    eventPipelineJumiaGraphReceipts.unreviewedBranches(
      destination,
      env,
      sources,
      [],
      (path) => graph.moduleDependencies(destination, path)
    )
  ).toEqual([]);
});

const meteredDirectRefreshRoots = [
  'actions/route.ts',
  'consignment/get-jumia-consignment-stock.ts',
  'consignment/route.ts',
  'orders/[id]/items/route.ts',
  'orders/route.ts',
  'products/export/route.ts',
  'products/feed-status/route.ts',
  'products/preflight/route.ts',
];
const consignment = `${api}consignment/route.ts`;
const stockHelper = `${api}consignment/get-jumia-consignment-stock.ts`;
const connect = `${api}connect/route.ts`;
const oldConnectClaim = [
  connect,
  `${api}connect/post.ts`,
  `${api}connect/self-authorization-connect-request.ts`,
  `${api}connect/validate-jumia-self-authorization-for-connect.ts`,
  `${api}connect/claim-jumia-resumed-authorization.ts`,
];
const newMeteredLegacyPaths = [
  ...[
    ...meteredDirectRefreshRoots.map((path) => [`${api}${path}`]),
    ...[
      'attribute-sets/[attributeSetId]/route.ts',
      'brands/route.ts',
      'categories/route.ts',
    ].map((path) => [`${api}${path}`, metadata]),
    [consignment, stockHelper],
  ].flatMap((prefix) =>
    [[lease], [rotation, lease], [rotation]].map((branch) => [
      ...prefix,
      `${lib}client.ts`,
      persistence,
      ...branch,
      ...tail,
    ])
  ),
  [
    consignment,
    stockHelper,
    `${lib}client.ts`,
    `${lib}jumia-client-config.ts`,
    ...tail,
  ],
  [...oldConnectClaim, ...tail],
  [...oldConnectClaim, lease, ...tail],
  [...oldConnectClaim.slice(1), ...tail],
  [...oldConnectClaim.slice(1), lease, ...tail],
];

it('recognizes the 41 retained metered Web legacy paths, including the exact connect route and its authenticated handler', () => {
  expect(newMeteredLegacyPaths).toHaveLength(41);
  const sources = readFiles([...new Set(newMeteredLegacyPaths.flat())]);
  const graph = eventPipelineStaticModuleGraph.create(sources);
  const missing = newMeteredLegacyPaths.filter(
    (path) =>
      !path
        .slice(0, -1)
        .every((part, i) =>
          graph
            .moduleDependencies(path[0] ?? '', part)
            .includes(path[i + 1] ?? '')
        ) || !eventPipelineJumiaGraphReceipts.permits(path, sources)
  );
  expect(missing.map((path) => path.join(' -> '))).toEqual([]);
});

it('does not retain legacy refresh paths or a Web meter receipt for the retired stock route', () => {
  const stockRoute = `${api}products/stock/route.ts`;

  expect(
    eventPipelineJumiaLegacyRefreshReceipts.paths.some(
      ([root]) => root === stockRoute
    )
  ).toBe(false);
  expect(
    eventPipelineJumiaWebMeterReceipts.signerPrefixes.some(
      ([root]) => root === stockRoute
    )
  ).toBe(false);
  expect(eventPipelineJumiaWebMeterReceipts.pins.has(stockRoute)).toBe(false);
});

it('leaves the unchanged self-authorization claim private to the exact connect handler', () => {
  const path = [...oldConnectClaim, lease, ...tail];
  const claim = oldConnectClaim.at(-1) ?? '';
  const sources = readFiles(path);
  expect(eventPipelineJumiaGraphReceipts.permits(path.slice(2), sources)).toBe(
    false
  );
  sources.set(
    claim,
    `${readSource(claim)}\nexport const unrelated = process.env.SUPABASE_SERVICE_ROLE_KEY;`
  );
  expect(eventPipelineJumiaGraphReceipts.permits(path, sources)).toBe(false);
});

it('does not retain meter or legacy refresh authority for the retired update route', () => {
  const retired = `${api}products/update/route.ts`;
  const inheritedPaths = [
    ...eventPipelineJumiaWebMeterReceipts.signerPrefixes,
    ...eventPipelineJumiaWebMeterReceipts.originPrefixes,
    ...eventPipelineJumiaLegacyRefreshReceipts.paths,
  ];

  expect(inheritedPaths.filter((path) => path.includes(retired))).toEqual([]);
  expect(eventPipelineJumiaWebMeterReceipts.pins.has(retired)).toBe(false);
});
