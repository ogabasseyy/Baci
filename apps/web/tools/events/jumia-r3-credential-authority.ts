import { createHash } from 'node:crypto';
import ts from '@typescript/typescript6';
import { parseEventPipelineTypeScriptSource } from '../../src/lib/events/event-pipeline-typescript-source';
import { resolveLexicalModuleSpecifier } from './analytics-delivery-module-specifier';
import { jumiaR3IssuerInspection } from './jumia-r3-issuer-inspection';

const root = 'apps/web/src/lib/jumia/';
const config = `${root}explicit-jumia-environment.ts`;
const coordinator = `${root}run-jumia-protected-preflight.ts`;
const issuer = `${root}jumia-preflight-credential-rpc.ts`;
const preparer = `${root}jumia-preflight-credential-preparation.ts`;
const fence = `${root}jumia-preflight-credential-preparation-fence.ts`;
const wire = `${root}jumia-single-https-attempt.ts`;
const webBinder = `${root}bind-retained-jumia-web-client.ts`;
const selfAuthorization =
  'apps/web/src/app/api/marketplace/jumia/connect/retained-self-authorization.ts';
const reviewedWebWires = new Map(
  Object.entries({
    [`${root}jumia-create-product-transport.ts`]:
      '8d8f7e10918d5175c189e8fd39dda743e541c3879016b341eb0a22ad9c2c9410',
    [`${root}jumia-create-read-once.ts`]:
      '2e74567e0aa611071239177b3bd528e3ca0002692734636395beb26d662af5da',
    [`${root}vps-order-send.ts`]:
      '5f4598631a7593895165c74443edc47e5354ce4a8afca54aadc6a389fd157c91',
    [`${root}web-order-expo-acceptance.ts`]:
      '26a65f835042e174d8be6e8d97dfa7d735c943851c7a6d530a06692f836476f8',
    [`${root}web-order-expo-receipts.ts`]:
      'f012a8badf1e01edcf739184b30f6d90389fbc08d7d4e32236351b3fa7eb80e7',
    [`${root}web-operational-shops-transport.ts`]:
      'f258aebc8bf5a158f61e5a09ac2de75c20885bc4ca8d3dbb8bf47aa118f964c5',
    [`${root}web-stock-post-transport.ts`]:
      'f1c66b93c85f3b721200887eb92a50becf7786c8f03e4c58c22a07956da60ce0',
    [`${root}web-stock-read-transport.ts`]:
      'a06c8540b979eb62320ec42ed7d0e92840b50997438c66a142df6cca1fdb04f0',
    [`${root}web-stock-target-proof.ts`]:
      'ea374696494160522d5fc86cfdce2aa5343da956c54c8ae20027ed93ab3234ae',
  })
);
const wireConsumers = new Set([
  issuer,
  `${root}jumia-quota-client.ts`,
  `${root}jumia-preflight-proof-rpc.ts`,
  `${root}jumia-preflight-scheduler-client.ts`,
  `${root}jumia-fresh-oauth-shops.ts`,
  `${root}jumia-retained-destination-shops.ts`,
  webBinder,
  selfAuthorization,
  ...reviewedWebWires.keys(),
]);
const rpc = 'read_jumia_preflight_scheduler_credential';
const role = 'jumia_preflight_credential_reader';
const privateEntrypoints = new Map([
  [coordinator, 'runJumiaProtectedPreflight'],
  [issuer, 'createJumiaPreflightCredentialRpc'],
  [preparer, 'createJumiaPreflightCredentialPreparation'],
  [wire, 'sendJumiaSingleHttpsAttempt'],
]);
const coordinatorDependencies = new Map([
  [issuer, 'createJumiaPreflightCredentialRpc'],
  [preparer, 'createJumiaPreflightCredentialPreparation'],
  [`${root}run-jumia-preflight-proof-job.ts`, 'runJumiaPreflightProofJob'],
  [`${root}run-jumia-preflight-tick.ts`, 'runJumiaPreflightTick'],
]);

// Privileged source changes require independent review and exact re-pinning.
const reviewedSources = new Map([
  [config, '50ad992f89e0caaf6366cbb0d3f7dc055a5e2c0a66f99cecb4260063caff16b2'],
  ...reviewedWebWires,
  [issuer, '3e258a956f1a91bdaa60e6021bd0c513f9b9b6e0b62a9620db605b917f0b1f5a'],
  [wire, '143aa373d7e77e400c7c2351f6f3e0751c20ed959d6726035c221b20a481a58e'],
  [
    webBinder,
    '92eff5c7622cb1d8c85519630b27c6bba1b86f0ef2bcd4f55ff66fcf6c00c0a6',
  ],
  [
    selfAuthorization,
    '8cc8b9cc97704208492ebb0ed00cf47c489258a44109a819ceae37104662764c',
  ],
  [
    'apps/web/src/app/api/marketplace/jumia/connect/retained-discovery-claim.ts',
    '9bbdf6c9de890dcca307a4937f268cd3a3ab4a0a4ae425e4721950a52c002650',
  ],
  [
    `${root}create-retained-jumia-web-transport.ts`,
    '64bbf3dd621383028023c3e118929557815eee9aa875e6cfb7c492768829c776',
  ],
  [
    `${root}jumia-retained-transport.ts`,
    'b5d6fb16061dda66ba1eb8e4740c261b4707c5c99aab6e05b863996bad9a40e5',
  ],
  [
    `${root}jumia-retained-vendor-url.ts`,
    '9148b05b20ee3864b8348bd9a6c547ed96be73f3b039fed48f12e527f81511db',
  ],
  [
    `${root}jumia-quota-client.ts`,
    'da7f4ded16d5ea720340b622eed568c921144c7fd90a1202bdf6bb3aadab5ecc',
  ],
  [
    `${root}jumia-preflight-proof-rpc.ts`,
    '79ca3877b2f8b92197b4b2b3a07394f37af7e4a05fee7247f17577bf18a1979a',
  ],
  [
    `${root}jumia-preflight-scheduler-client.ts`,
    '380ead0104c53f6749eddc94fb25c63348256444db468645a3825abb9596628f',
  ],
  [
    `${root}jumia-preflight-proof-rpc-result.ts`,
    'ad380cd06b8b02cd3483f3e0925d6c5af87ca4cc228305a146371a91deb30c66',
  ],
  [
    `${root}jumia-fresh-oauth-shops.ts`,
    '30771f8412cb96888a663d3d0547d8274941b89439102173026ec3481cc7e127',
  ],
  [
    `${root}jumia-retained-destination-shops.ts`,
    'e3c275e3051ff79fec52433cbab9205047e9c02e6a4fed4418b92659e6717ca0',
  ],
  [
    `${root}jumia-preflight-utc-expiry.ts`,
    '2d471fb08b3c7bcc700ba36c9a6b7affeefd322aa35392931d6d7555d7c15cd3',
  ],
  [
    preparer,
    'b4bce00ee8c6ee19feb11a30fb95331ee352708f1d4244d1d2e611cae89f3773',
  ],
  [
    coordinator,
    'd2ff8ef94d70d8e51adc5ba57ffab3246f654c8420147dbeec552b93bf41f9ed',
  ],
  [fence, '976ad9d50e762f276b8abb8bae267dcc2f687ba5c243cdcbc3779e90ec839c03'],
  [
    `${root}jumia-preflight-admission-budget.ts`,
    '2e777e291ee86363a4c1482a6462d2afedf14a2f7e193c3c02cb27be6d00e984',
  ],
  [
    `${root}jumia-preflight-proof-observation.ts`,
    '4b2b6e6aa0d3ddb60e654b230108156aa6070a792e088eac2dbafef2cd1670fa',
  ],
  [
    `${root}run-jumia-preflight-page.ts`,
    'ebc3f15a633ec43b51e2e529a280471e247350ccb888af6199fd685039aeb30a',
  ],
  [
    'apps/web/src/schemas/jumia/preflight-credential-reply.ts',
    'b31b9f2cffabe6d98976e42181ba8b7deb898173878dadb40120e78bb172590c',
  ],
]);

function hasSourceDrift(path: string, source: string): boolean {
  const expected = reviewedSources.get(path);
  return (
    !!expected && createHash('sha256').update(source).digest('hex') !== expected
  );
}

function targetFromSpecifier(specifier: string): string | undefined {
  const name =
    /(?:^|\/)(jumia-preflight-credential-rpc|jumia-preflight-credential-preparation(?:-fence)?|run-jumia-protected-preflight|jumia-single-https-attempt)(?:\.[cm]?[jt]sx?)?(?:[?#].*)?$/.exec(
      specifier
    )?.[1];
  return name && `${root}${name}.ts`;
}
function hasOnlyNamedImport(
  file: ts.SourceFile,
  specifier: string,
  entry: string
): boolean {
  const exact = file.statements.filter((node) =>
    jumiaR3IssuerInspection.exactNamedImport(node, specifier, entry)
  );
  if (exact.length !== 1 || jumiaR3IssuerInspection.hasUseClient(file))
    return false;
  function additional(node: ts.Node): true | undefined {
    if (
      node.parent !== exact[0] &&
      (ts.isStringLiteralLike(node) ||
        ts.isTemplateExpression(node) ||
        ts.isBinaryExpression(node)) &&
      resolveLexicalModuleSpecifier(node, file, node) === specifier
    ) {
      return true;
    }
    return ts.forEachChild(node, additional);
  }
  return !additional(file);
}
function allowsCoordinatorImport(
  path: string,
  file: ts.SourceFile,
  specifier: string,
  target: string
): boolean {
  const entry = coordinatorDependencies.get(target);
  return (
    path === coordinator &&
    !!entry &&
    specifier === `./${target.slice(root.length, -3)}` &&
    hasOnlyNamedImport(file, specifier, entry)
  );
}
function refusedImport(
  path: string,
  file: ts.SourceFile,
  specifier: string,
  resolved?: string
): boolean {
  const target = resolved ?? targetFromSpecifier(specifier);
  if (target === fence) {
    // The exact preparer and its import clause are both byte-pinned.
    return (
      path !== preparer ||
      specifier !== './jumia-preflight-credential-preparation-fence'
    );
  }
  if (target === wire)
    return (
      !wireConsumers.has(path) ||
      specifier !==
        (path === selfAuthorization
          ? '@/lib/jumia/jumia-single-https-attempt'
          : './jumia-single-https-attempt') ||
      !hasOnlyNamedImport(file, specifier, 'sendJumiaSingleHttpsAttempt')
    );
  return (
    !!target &&
    privateEntrypoints.has(target) &&
    !allowsCoordinatorImport(path, file, specifier, target)
  );
}
function refusedEdge(
  path: string,
  source: string,
  specifier: string,
  target?: string
): boolean {
  const resolved = target ?? targetFromSpecifier(specifier);
  return (
    !!resolved &&
    (resolved === fence || privateEntrypoints.has(resolved)) &&
    refusedImport(
      path,
      parseEventPipelineTypeScriptSource(path, source),
      specifier,
      resolved
    )
  );
}

function acceptsLegacyEdge(
  path: string,
  source: string,
  specifier: string,
  target: string
): boolean {
  return (
    path === coordinator &&
    allowsCoordinatorImport(
      path,
      parseEventPipelineTypeScriptSource(path, source),
      specifier,
      target
    )
  );
}

function refusedLiteral(path: string, value: string): boolean {
  const rpcPath = `rpc/${rpc}`;
  return (
    ((value.startsWith(rpcPath) || value.includes(`/${rpcPath}`)) &&
      !(path === issuer && value === `rest/v1/${rpcPath}`)) ||
    (path !== issuer && (value === rpc || value === role))
  );
}

function refusedSource(path: string, file: ts.SourceFile): boolean {
  const entry = privateEntrypoints.get(path);
  return (
    !!entry &&
    (jumiaR3IssuerInspection.hasUseClient(file) ||
      !jumiaR3IssuerInspection.exactExports(file, entry) ||
      !file.statements.some(
        (statement) =>
          ts.isImportDeclaration(statement) &&
          !statement.importClause &&
          ts.isStringLiteral(statement.moduleSpecifier) &&
          statement.moduleSpecifier.text === 'server-only'
      ))
  );
}

export const jumiaR3CredentialAuthority = {
  acceptsLegacyEdge,
  allowsCoordinatorImport,
  hasSourceDrift,
  privateEntrypoints,
  refusedImport,
  refusedEdge,
  refusedLiteral,
  refusedSource,
  targetFromSpecifier,
};
