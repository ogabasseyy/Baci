import ts from '@typescript/typescript6';
import { frozenEventPipelineAuthoritySources } from '../../src/lib/events/event-pipeline-frozen-authority-sources';
import { parseEventPipelineTypeScriptSource } from '../../src/lib/events/event-pipeline-typescript-source';
import { frozenRouteHashFinding } from './event-pipeline-boundary-hash';
import { jumiaDormantWebReceipts } from './event-pipeline-jumia-dormant-web-receipts';
import { eventPipelineJumiaLegacyRefreshReceipts } from './event-pipeline-jumia-legacy-refresh-receipts';
import { findJumiaUnreviewedReceiptForks } from './event-pipeline-jumia-receipt-forks';
import { eventPipelineJumiaWebMeterReceipts } from './event-pipeline-jumia-web-meter-receipts';
import { serviceRoleCredentialAuthority } from './event-pipeline-service-role-credential-analysis';

const web = 'apps/web/src';
const jumia = `${web}/lib/jumia`;
const api = `${web}/app/api/marketplace/jumia`;
const callback = `${api}/callback`;
const browserRoute = `${callback}/route.ts`;
const browserHandler = `${callback}/handler.ts`;
const browserFlow = `${callback}/callback-flow.ts`;
const browserRuntime = `${callback}/runtime.ts`;
const browserImplementation = `${callback}/runtime-impl.ts`;
const exchange = `${api}/connect/exchange/route.ts`;
const destination = `${api}/destination-context/route.ts`;
const fresh = `${jumia}/jumia-fresh-oauth-shops.ts`;
const quota = `${jumia}/jumia-quota-client.ts`;
const coordinator = `${jumia}/run-jumia-protected-preflight.ts`;
const credential = `${jumia}/jumia-preflight-credential-rpc.ts`;
const proofJob = `${jumia}/run-jumia-preflight-proof-job.ts`;
const proof = `${jumia}/jumia-preflight-proof-rpc.ts`;
const tick = `${jumia}/run-jumia-preflight-tick.ts`;
const worker = `${jumia}/jumia-preflight-scheduler-client.ts`;
const scopedJwt = `${web}/lib/supabase/scoped-jwt.ts`;
const signer = 'apps/web/src/lib/agentic/jwt-signing-material.ts';
const env = 'apps/web/src/env.ts';
const cli = `${web}/scripts/sync-jumia-orders.ts`;
const cliOrderSync = `${jumia}/order-sync.ts`;
const expo = `${web}/lib/expo-push.ts`;
const admin = `${web}/lib/supabase/admin.ts`;

// Exact already-reviewed chains. This receipt does not authorize a caller to
// use any other env binding, an additional signer or an unpinned relay.
const sourcePins = new Map<string, string | undefined>([
  ...jumiaDormantWebReceipts.pins,
  ...eventPipelineJumiaLegacyRefreshReceipts.sourcePins,
  ...eventPipelineJumiaWebMeterReceipts.pins,
  [
    browserRoute,
    '8486e6e6b6a452b7f4088131a63e16c1c1f95644c0fc67715e39b7a8e86b47bc',
  ],
  [
    browserHandler,
    'c56f225467ff57610082670f2875cff04c060e133c5b67d1f4ba450a144e5b54',
  ],
  [
    browserFlow,
    '0cbb60d3fea571d561ff6a97345030299151d71435f95ebea40d0260bd4a0ea3',
  ],
  [
    browserRuntime,
    '9f1388d9963320ceef7e05dc4f3808b1017b3bce3ae4e126ef549466d30e4fad',
  ],
  [
    browserImplementation,
    '00a703eca46b56b2df26976e64cde345152ee1b2d1027ef8a3a242d9e15cf9aa',
  ],
  [
    exchange,
    '43a0ac898c0a61ad4363a831862dcb979333b1cd3e65fd75e03befb8cdef8b1e',
  ],
  [
    destination,
    'd1e4fb86d838521b95b020721767ccbc52616dd11480f91449b78e60f9060d57',
  ],
  [fresh, '30771f8412cb96888a663d3d0547d8274941b89439102173026ec3481cc7e127'],
  [quota, 'da7f4ded16d5ea720340b622eed568c921144c7fd90a1202bdf6bb3aadab5ecc'],
  [
    coordinator,
    'd2ff8ef94d70d8e51adc5ba57ffab3246f654c8420147dbeec552b93bf41f9ed',
  ],
  [
    credential,
    '3e258a956f1a91bdaa60e6021bd0c513f9b9b6e0b62a9620db605b917f0b1f5a',
  ],
  [
    proofJob,
    '89aa5433ac86c1d1974cc468367100639d9faa2c32f946c0b51dad28ca4ecd13',
  ],
  [proof, '79ca3877b2f8b92197b4b2b3a07394f37af7e4a05fee7247f17577bf18a1979a'],
  [tick, '271374607c0fdc60d204b19fb5dd15e01b52c8b88ceed61ad56f5832f7a6a3c8'],
  [worker, '380ead0104c53f6749eddc94fb25c63348256444db468645a3825abb9596628f'],
  [
    scopedJwt,
    'c229010f297c9a5361b46db9ec518912ed37a97a93638948dbb660057f229f02',
  ],
  [signer, frozenEventPipelineAuthoritySources[signer]],
  [env, serviceRoleCredentialAuthority.ledgers.preExistingReaderHashes[env]],
  // Existing notification wiring moved from order-sync-operations to
  // order-sync (5e11628b85). This is a relocation, not a new CLI grant.
  [cli, '2d6766bf7e04b756134aa17ea01bb5283e5333567a8835ebc99ad9a241f70d3c'],
  [
    cliOrderSync,
    '415e0f1c617ff50c312404f2b247a5fc477a73a50fa6bcc08c8b9eaf071e3aba',
  ],
  [expo, '76990f1629ef49894bf151fb2b8d50457ccbbbbafa3b36be0dfafe2df818ad39'],
  [admin, '3981eb3cad61ba750150033bd0098f0e0af227afa07f1c1ed82c3b808a44b8c6'],
]);

const signerTail = [scopedJwt, signer, env];
const oauthPrefixes = [
  [
    browserRoute,
    browserHandler,
    browserFlow,
    browserRuntime,
    browserImplementation,
    fresh,
    quota,
  ],
  [exchange, fresh, quota],
  [destination, quota],
];
const dormantCronPrefixes = [
  [coordinator, credential],
  [coordinator, proofJob, proof],
  [coordinator, tick, worker],
];
const dormantQuotaPrefixes = [
  ...jumiaDormantWebReceipts.quotaPrefixes.map((prefix) => [...prefix, quota]),
  [coordinator, proofJob, quota],
  [coordinator, tick, quota],
];

const terminalBindings = new Map<string, readonly string[]>([
  eventPipelineJumiaWebMeterReceipts.originTerminal,
  [
    signer,
    [
      'getSupabaseAgenticJwtPrivateJwk',
      'getSupabaseAnonKey',
      'getSupabaseJwtSecret',
      'getSupabaseLegacyAnonJwt',
    ],
  ],
  [coordinator, ['getCronSecret', 'getJumiaAuthorizationEncryptionKey']],
  [credential, ['getCronSecret', 'getSupabaseUrl']],
  [proof, ['getCronSecret', 'getSupabaseUrl']],
  [worker, ['getCronSecret', 'getSupabaseUrl']],
  [expo, ['getExpoAccessToken']],
  [admin, ['getSupabaseServiceRoleKey', 'getSupabaseUrl']],
]);

const pathKey = (path: readonly string[]) => JSON.stringify(path);
const approvedChains = new Map<string, readonly string[]>();
const approve = (path: readonly string[]) =>
  approvedChains.set(pathKey(path), path);
for (const path of eventPipelineJumiaLegacyRefreshReceipts.paths) approve(path);
approve([coordinator, env]);
for (const prefix of [
  [cli, cliOrderSync, expo],
  [cliOrderSync, expo],
]) {
  approve([...prefix, env]);
  approve([...prefix, admin, env]);
}
// Changed-file scanning can start at an existing authorized Jumia relay.
// Register only those exact suffixes, never the shared signer as a root.
for (const prefix of [
  ...oauthPrefixes,
  ...dormantCronPrefixes,
  ...dormantQuotaPrefixes,
  ...eventPipelineJumiaWebMeterReceipts.signerPrefixes,
]) {
  for (let start = 0; start < prefix.length; start++)
    approve([...prefix.slice(start), ...signerTail]);
}
for (const prefix of [
  ...dormantCronPrefixes,
  jumiaDormantWebReceipts.expoPrefix,
  ...eventPipelineJumiaWebMeterReceipts.originPrefixes,
]) {
  for (let start = 0; start < prefix.length; start++)
    approve([...prefix.slice(start), env]);
}

function hasExactTerminalImport(path: string, source: string): boolean {
  if (path === jumiaDormantWebReceipts.settlement)
    return jumiaDormantWebReceipts.hasLazyExpoGetter(
      parseEventPipelineTypeScriptSource(path, source)
    );
  const expected = terminalBindings.get(path);
  if (!expected) return false;
  const file = parseEventPipelineTypeScriptSource(path, source);
  return file.statements.some((node) => {
    if (
      !ts.isImportDeclaration(node) ||
      !ts.isStringLiteral(node.moduleSpecifier) ||
      node.moduleSpecifier.text !== '@/env' ||
      node.attributes
    )
      return false;
    const clause = node.importClause;
    const names = clause?.namedBindings;
    return (
      !!clause &&
      !clause.name &&
      !clause.isTypeOnly &&
      !!names &&
      ts.isNamedImports(names) &&
      names.elements.length === expected.length &&
      expected.every((name) =>
        names.elements.some(
          (binding) =>
            !binding.isTypeOnly &&
            (binding.propertyName
              ? `${binding.propertyName.text}:${binding.name.text}`
              : binding.name.text) === name
        )
      )
    );
  });
}

function permits(
  path: readonly string[],
  sources: ReadonlyMap<string, string>
): boolean {
  if (!approvedChains.has(pathKey(path))) return false;
  const terminal = path.at(-2);
  const terminalSource = terminal && sources.get(terminal);
  return (
    !!terminal &&
    !!terminalSource &&
    hasExactTerminalImport(terminal, terminalSource) &&
    path.every((part) => {
      const digest = sourcePins.get(part);
      const source = sources.get(part);
      return (
        !!digest &&
        source !== undefined &&
        !frozenRouteHashFinding(part, source, digest)
      );
    })
  );
}

function unreviewedBranches(
  root: string,
  target: string,
  sources: ReadonlyMap<string, string>,
  legacyPaths: readonly (readonly string[])[],
  dependencies: (path: string) => readonly string[]
): string[][] {
  if (target !== env) return [];
  const approved = [...approvedChains.values()].filter(
    (path) => path[0] === root && path.length > 2 && permits(path, sources)
  );
  if (!approved.length) return [];
  return findJumiaUnreviewedReceiptForks(
    root,
    target,
    approved,
    legacyPaths,
    dependencies
  );
}

export const eventPipelineJumiaGraphReceipts = {
  permits,
  unreviewedBranches,
} as const;
