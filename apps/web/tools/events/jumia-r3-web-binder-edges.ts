import ts from '@typescript/typescript6';
import { analyticsDeliveryModuleGraph } from './analytics-delivery-module-graph';
import { jumiaR3IssuerInspection } from './jumia-r3-issuer-inspection';

const root = 'apps/web/src/app/api/marketplace/jumia/';
const specifier = '@/lib/jumia/bind-retained-jumia-web-client';
const symbol = 'bindRetainedJumiaWebClient';
const binder = 'apps/web/src/lib/jumia/bind-retained-jumia-web-client.ts';
const selfAuthorization = `${root}connect/retained-self-authorization.ts`;
const selfBinder = 'bindRetainedSelfAuthorization';
const discoveryClaim = `${root}connect/retained-discovery-claim.ts`;
const claimBinder = 'bindRetainedDiscoveryClaim';
const targets = new Map([
  [binder, ''],
  [selfAuthorization, ''],
  [discoveryClaim, ''],
]);
const paths = new Map<string, readonly string[]>([
  [`${root}categories/route.ts`, ['categories']],
  [`${root}brands/route.ts`, ['brands']],
  [`${root}attribute-sets/[attributeSetId]/route.ts`, ['attribute-set']],
  [`${root}products/preflight/route.ts`, ['product-preflight']],
  [`${root}products/import/route.ts`, ['product-import']],
  [`${root}products/export/route.ts`, ['product-export']],
  [`${root}products/feed-status/route.ts`, ['product-feed-status']],
  [`${root}products/stock/route.ts`, ['product-stock']],
  [`${root}products/update/route.ts`, ['product-update']],
  [`${root}orders/route.ts`, ['manual-orders']],
  [`${root}orders/[id]/items/route.ts`, ['order-items']],
  [`${root}actions/route.ts`, ['actions']],
  [`${root}consignment/get-jumia-consignment-stock.ts`, ['consignment-stock']],
  [`${root}consignment/route.ts`, ['consignment-create', 'consignment-update']],
]);

type Report = (message: string) => void;

function exactImport(node: ts.Node): boolean {
  return (
    ts.isImportDeclaration(node) &&
    !node.attributes &&
    jumiaR3IssuerInspection.exactNamedImport(node, specifier, symbol)
  );
}

function checkImport(path: string, text: string, node: ts.Node, add: Report) {
  if (
    !text.includes('bind-retained-jumia-web-client') &&
    !text.includes('retained-self-authorization') &&
    !text.includes('retained-discovery-claim')
  )
    return;
  const resolved = analyticsDeliveryModuleGraph.resolveLocalModule(
    path,
    text.replace(/[?#].*$/, ''),
    targets
  );
  if (resolved === binder && (!paths.has(path) || !exactImport(node)))
    add('unauthorized retained Web binder import');
  if (
    resolved === selfAuthorization &&
    (path !== `${root}connect/post.ts` ||
      !ts.isImportDeclaration(node) ||
      !!node.attributes ||
      !jumiaR3IssuerInspection.exactNamedImport(
        node,
        './retained-self-authorization',
        selfBinder
      ))
  )
    add('unauthorized retained Self Authorization import');
  if (
    resolved === discoveryClaim &&
    (path !== `${root}connect/self-authorization-connect-request.ts` ||
      !ts.isImportDeclaration(node) ||
      !!node.attributes ||
      !jumiaR3IssuerInspection.exactNamedImport(
        node,
        './retained-discovery-claim',
        claimBinder
      ))
  )
    add('unauthorized retained discovery claim import');
}

function checkSource(file: ts.SourceFile, add: Report) {
  const entry =
    file.fileName === binder
      ? symbol
      : file.fileName === selfAuthorization
        ? selfBinder
        : file.fileName === discoveryClaim
          ? claimBinder
          : undefined;
  if (entry) {
    if (
      jumiaR3IssuerInspection.hasUseClient(file) ||
      !jumiaR3IssuerInspection.exactExports(file, entry) ||
      !file.statements.some(
        (node) =>
          ts.isImportDeclaration(node) &&
          !node.importClause &&
          ts.isStringLiteral(node.moduleSpecifier) &&
          node.moduleSpecifier.text === 'server-only'
      )
    )
      add('unreviewed retained Web binder entrypoint');
    return;
  }
  if (!file.text.includes(symbol)) return;
  const scopes = paths.get(file.fileName);
  const imports = file.statements.filter(exactImport);
  if (!scopes || imports.length === 0) return;
  const seen = new Set<string>();
  let unapproved =
    imports.length !== 1 || jumiaR3IssuerInspection.hasUseClient(file);
  function visit(node: ts.Node): void {
    if (
      ts.isIdentifier(node) &&
      node.text === symbol &&
      !ts.isImportSpecifier(node.parent)
    ) {
      const call = node.parent;
      const scope = ts.isCallExpression(call) ? call.arguments[1] : undefined;
      if (
        !ts.isCallExpression(call) ||
        call.expression !== node ||
        call.questionDotToken ||
        call.arguments.length !== 3 ||
        !scope ||
        !ts.isStringLiteral(scope) ||
        !scopes?.includes(scope.text) ||
        seen.has(scope.text)
      )
        unapproved = true;
      else seen.add(scope.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  if (unapproved || seen.size !== scopes.length)
    add('unauthorized retained Web binder use');
}

export const jumiaR3WebBinderEdges = { checkImport, checkSource } as const;
