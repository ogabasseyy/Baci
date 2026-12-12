import ts from '@typescript/typescript6';
import { analyticsDeliveryModuleGraph } from './analytics-delivery-module-graph';
import { frozenRouteHashFinding } from './event-pipeline-boundary-hash';
import { eventPipelineProductionSurface } from './event-pipeline-production-surface';
import { jumiaR3IssuerInspection } from './jumia-r3-issuer-inspection';
import { jumiaR3QuotaPermitUse } from './jumia-r3-quota-permit-use';

const { identifier, retainedDestinationMethod, validPermitUse } =
  jumiaR3QuotaPermitUse;

const lib = 'apps/web/src/lib/jumia';
const api = 'apps/web/src/app/api/marketplace/jumia';
const callback = `${api}/callback`;
const quota = `${lib}/jumia-quota-client.ts`;
const fresh = `${lib}/jumia-fresh-oauth-shops.ts`;
const destination = `${api}/destination-context/route.ts`;
const mobile = `${api}/connect/exchange/route.ts`;
const browser = `${callback}/runtime-impl.ts`;
const webBinder = `${lib}/bind-retained-jumia-web-client.ts`;
const selfAuthorization = `${api}/connect/retained-self-authorization.ts`;
const quotaExport = 'reserveJumiaRequestSlot';
const quotaRpc = 'reserve_jumia_request_slot';
const discovery = 'discoverFreshJumiaOAuthShops';
const selection = 'isJumiaFreshOAuthShopQuotaSelected';
const freshExports = [discovery, selection];
const freshSpecifier = '@/lib/jumia/jumia-fresh-oauth-shops';
const localQuotaSpecifier = './jumia-quota-client';

// These dormant server transports already have whole-source receipts in the
// credential verifier. Admit just their direct named quota imports here.
const dormantQuotaConsumers = new Set([
  `${lib}/web-stock-read-transport.ts`,
  `${lib}/web-operational-shops-transport.ts`,
  `${lib}/web-stock-target-proof.ts`,
]);

// Reviewed Q1 and environment hardening: pin auth, selection, exchange and
// discovery as one flow. Repin only after reviewing changes to that flow.
const oauthFlowReceipts = new Map([
  [browser, 'becb372694bb30c522e12168ecd9eb3e7b4aaa15d6d2bbc562cf3c4895514b91'],
  [mobile, '43a0ac898c0a61ad4363a831862dcb979333b1cd3e65fd75e03befb8cdef8b1e'],
]);

type Edge = Readonly<{
  target: string;
  specifier: string;
  names: readonly string[];
  alias?: string;
  typeOnly?: true;
}>;

const quotaEdge = (specifier: string, typeOnly?: true): Edge => ({
  target: quota,
  specifier,
  names: [quotaExport],
  typeOnly,
});
const freshEdge: Edge = {
  target: fresh,
  specifier: freshSpecifier,
  names: freshExports,
};
const edges = new Map<string, Edge>([
  [fresh, quotaEdge(localQuotaSpecifier)],
  [destination, quotaEdge('@/lib/jumia/jumia-quota-client')],
  [browser, freshEdge],
  [mobile, freshEdge],
  [webBinder, quotaEdge(localQuotaSpecifier)],
  ...Array.from(
    dormantQuotaConsumers,
    (path) => [path, quotaEdge(localQuotaSpecifier)] as const
  ),
  [selfAuthorization, { ...freshEdge, names: [discovery] }],
  [`${lib}/run-jumia-preflight-page.ts`, quotaEdge(localQuotaSpecifier, true)],
  [`${lib}/run-jumia-preflight-tick.ts`, quotaEdge(localQuotaSpecifier)],
  [`${lib}/run-jumia-preflight-proof-job.ts`, quotaEdge(localQuotaSpecifier)],
]);

// The browser callback currently delegates GET through these server modules.
// Pin those existing relays so no alternate route can reuse the quota edge.
const browserRelays = new Map<string, string>();
for (const [from, to, alias] of [
  ['runtime', 'runtime-impl', 'runJumiaCallbackRuntime'],
  ['callback-flow', 'runtime', 'runCallbackFlow'],
  ['handler', 'callback-flow', 'runJumiaCallback'],
  ['route', 'handler', 'handleJumiaCallback'],
] as const) {
  const path = `${callback}/${from}.ts`;
  edges.set(path, {
    target: `${callback}/${to}.ts`,
    specifier: `./${to}`,
    names: ['GET'],
    alias,
  });
  browserRelays.set(path, alias);
}

const approvedRoutes = new Map([
  [browser, 'GET'],
  [mobile, 'POST'],
  [destination, 'GET'],
]);
const targets = new Map(
  [quota, fresh, ...approvedRoutes.keys(), ...browserRelays.keys()].map(
    (path) => [path, '']
  )
);

function matchesImport(node: ts.Node, edge: Edge): boolean {
  if (
    !ts.isImportDeclaration(node) ||
    !ts.isStringLiteral(node.moduleSpecifier) ||
    node.moduleSpecifier.text !== edge.specifier ||
    node.attributes
  )
    return false;
  const clause = node.importClause;
  const named = clause?.namedBindings;
  return (
    !!clause &&
    !clause.name &&
    clause.isTypeOnly === !!edge.typeOnly &&
    !!named &&
    ts.isNamedImports(named) &&
    named.elements.length === edge.names.length &&
    edge.names.every((name) =>
      named.elements.some(
        (element) =>
          !element.isTypeOnly &&
          element.propertyName?.text === (edge.alias ? name : undefined) &&
          element.name.text === (edge.alias ?? name)
      )
    )
  );
}

function checkImport(path: string, text: string, node: ts.Node, add: Report) {
  const target = analyticsDeliveryModuleGraph.resolveLocalModule(
    path,
    text.replace(/[?#].*$/, ''),
    targets
  );
  if (!target) return;
  const edge = edges.get(path);
  if (!edge || edge.target !== target || !matchesImport(node, edge))
    add(`unauthorized import of ${target}`);
}

type Report = (message: string) => void;

function exported(node: ts.Node) {
  return (
    ts.isExportDeclaration(node) ||
    ts.isExportAssignment(node) ||
    (ts.canHaveModifiers(node) &&
      ts
        .getModifiers(node)
        ?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword))
  );
}

function hasExactRelayExport(file: ts.SourceFile, alias: string): boolean {
  const [importer, statement] = file.statements;
  if (
    file.statements.length !== 2 ||
    !importer ||
    !ts.isImportDeclaration(importer) ||
    !statement ||
    !ts.isVariableStatement(statement) ||
    !exported(statement)
  )
    return false;
  const { declarations, flags } = statement.declarationList;
  const [entry] = declarations;
  return (
    declarations.length === 1 &&
    !!entry &&
    Boolean(flags & ts.NodeFlags.Const) &&
    identifier(entry.name, 'GET') &&
    identifier(entry.initializer, alias)
  );
}

function checkSource(file: ts.SourceFile, freshPresent: boolean, add: Report) {
  const path = file.fileName;
  const dormant = dormantQuotaConsumers.has(path);
  if (
    !targets.has(path) &&
    path !== webBinder &&
    path !== selfAuthorization &&
    !dormant
  )
    return;
  if (
    jumiaR3IssuerInspection.hasUseClient(file) ||
    ((path === browser || path === fresh) &&
      eventPipelineProductionSurface.isIndependent(path, file.text))
  )
    add('unexpected runtime entrypoint');
  const receipt = oauthFlowReceipts.get(path);
  if (receipt && frozenRouteHashFinding(path, file.text, receipt))
    add('unreviewed OAuth quota flow');
  const entry = approvedRoutes.get(path);
  if (entry && !jumiaR3IssuerInspection.exactExports(file, entry))
    add('unreviewed export');
  const relay = browserRelays.get(path);
  if (relay && !hasExactRelayExport(file, relay)) add('unreviewed export');
  if (path === fresh || dormant) {
    if (
      !file.statements.some(
        (node) =>
          ts.isImportDeclaration(node) &&
          !node.importClause &&
          ts.isStringLiteral(node.moduleSpecifier) &&
          node.moduleSpecifier.text === 'server-only'
      )
    )
      add('expected server-only marker');
  }
  if (path === fresh) {
    const exports = file.statements.filter(exported);
    if (
      exports.length !== freshExports.length ||
      !freshExports.every((name) =>
        exports.some(
          (node) =>
            ts.isFunctionDeclaration(node) &&
            identifier(node.name, name) &&
            node.body &&
            !(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Default)
        )
      )
    )
      add('unreviewed export');
  }
  const edge = edges.get(path);
  if (!edge) return;
  if (edge.target === fresh && !freshPresent)
    add('fresh quota transport is missing');
  const count = file.statements.filter((node) =>
    matchesImport(node, edge)
  ).length;
  // Older index snapshots may predate either cutover. If the retained
  // branch is present, however, the exact quota source must be present too.
  const destinationUsesQuota =
    path === destination &&
    (file.text.includes(retainedDestinationMethod) ||
      file.text.includes('retainedDestinationQuotaEnabled'));
  const requiresImport =
    path === fresh ||
    dormant ||
    path === webBinder ||
    edge.target === fresh ||
    relay !== undefined ||
    destinationUsesQuota;
  if (count > 1 || (requiresImport && count !== 1))
    add('expected one exact static quota capability import');
  if (
    (path === fresh || (path === destination && count > 0)) &&
    !validPermitUse(file, quotaExport, path === fresh ? discovery : undefined)
  )
    add('unreviewed quota permit use');
}

export const jumiaR3QuotaAuthority = {
  permitsNewIssuerImport: (path: string, target: string) =>
    target === quota &&
    (path === fresh ||
      path === destination ||
      path === webBinder ||
      dormantQuotaConsumers.has(path)),
  consumes: (path: string) =>
    (targets.has(path) && path !== quota) ||
    dormantQuotaConsumers.has(path) ||
    path === webBinder ||
    path === selfAuthorization,
  checkImport,
  checkSource,
  fresh,
  quota,
  quotaExport,
  quotaRpc,
  localQuotaSpecifier,
  isClassifiedRpc: (path: string, name: string) =>
    path === quota && name === quotaRpc,
};
