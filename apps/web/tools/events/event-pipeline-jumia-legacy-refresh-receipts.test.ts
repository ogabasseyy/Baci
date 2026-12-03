import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { eventPipelineJumiaGraphReceipts } from './event-pipeline-jumia-graph-receipts';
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
