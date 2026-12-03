import ts from '@typescript/typescript6';
import { rpcCallable } from '../../src/lib/events/event-pipeline-boundary-manifest';
import { parseEventPipelineTypeScriptSource } from '../../src/lib/events/event-pipeline-typescript-source';
import { analyticsDeliveryModuleGraph } from './analytics-delivery-module-graph';
import { resolveLexicalModuleSpecifier } from './analytics-delivery-module-specifier';
import { eventPipelineProductionSurface } from './event-pipeline-production-surface';
import { isTestSourcePath } from './event-pipeline-source-path';
import { eventPipelineStaticModuleGraph } from './event-pipeline-static-module-graph';

const root = 'apps/web/src/lib/jumia/';
const quota = `${root}jumia-quota-client.ts`;
const scheduler = `${root}jumia-preflight-scheduler-client.ts`;
const page = `${root}run-jumia-preflight-page.ts`;
const tick = `${root}run-jumia-preflight-tick.ts`;
const signerModule = '@/lib/supabase/scoped-jwt';
const scopedModule = '@/lib/supabase/scoped';
const issuerDependencies = new Set(
  [signerModule, scopedModule].flatMap((alias) => [
    alias,
    `apps/web/src/${alias.slice(2)}.ts`,
  ])
);

// Unregistered local code only; this grants no general RPC or signer authority.
const issuers = new Map([
  [
    quota,
    {
      rpcs: ['reserve_jumia_request_slot'],
      role: 'jumia_quota_reserver',
      claim: 'jumia_quota_context',
      context: 'server-quota-reserve',
    },
  ],
  [
    scheduler,
    {
      rpcs: ['claim_jumia_export_preflight', 'finish_jumia_export_preflight'],
      role: 'jumia_preflight_worker',
      claim: 'jumia_preflight_context',
      context: 'server-duplicate-preflight',
    },
  ],
]);
const boundaries = new Map([
  [quota, 'reserveJumiaRequestSlot'],
  [scheduler, 'createJumiaPreflightSchedulerClient'],
  [page, 'runJumiaPreflightPage'],
  [tick, 'runJumiaPreflightTick'],
]);
const reservedRpcs = new Set([...issuers.values()].flatMap(({ rpcs }) => rpcs));
type Issuer = NonNullable<ReturnType<typeof issuers.get>>;

function checkerFor(file: ts.SourceFile): ts.TypeChecker {
  const options = { noResolve: true, noLib: true, types: [] };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (path) => (path === file.fileName ? file : undefined);
  return ts.createProgram([file.fileName], options, host).getTypeChecker();
}

function constValue(
  checker: ts.TypeChecker,
  expression: ts.Expression | undefined
): ts.Expression | undefined {
  if (!expression || !ts.isIdentifier(expression)) return expression;
  const declaration = checker.getSymbolAtLocation(expression)?.valueDeclaration;
  if (
    !declaration ||
    !ts.isVariableDeclaration(declaration) ||
    !(ts.getCombinedNodeFlags(declaration.parent) & ts.NodeFlags.Const) ||
    !declaration.initializer ||
    declaration.initializer.pos >= expression.pos
  )
    return undefined;
  return constValue(checker, declaration.initializer);
}

function importedCall(
  checker: ts.TypeChecker,
  call: ts.CallExpression,
  specifier: string,
  name: string
): boolean {
  const declaration = checker.getSymbolAtLocation(call.expression)
    ?.declarations?.[0];
  if (
    !declaration ||
    !ts.isImportSpecifier(declaration) ||
    declaration.isTypeOnly ||
    (declaration.propertyName ?? declaration.name).text !== name
  )
    return false;
  const clause = declaration.parent.parent;
  return (
    !clause.isTypeOnly &&
    ts.isImportDeclaration(clause.parent) &&
    ts.isStringLiteral(clause.parent.moduleSpecifier) &&
    clause.parent.moduleSpecifier.text === specifier
  );
}

function hasClaims(
  payload: ts.Expression | undefined,
  issuer: Issuer
): boolean {
  if (!payload || !ts.isObjectLiteralExpression(payload)) return false;
  const required = new Map([
    ['role', issuer.role],
    [issuer.claim, issuer.context],
  ]);
  for (const property of payload.properties) {
    if (
      !ts.isPropertyAssignment(property) &&
      !ts.isShorthandPropertyAssignment(property)
    )
      return false;
    const { name } = property;
    if (!ts.isIdentifier(name) && !ts.isStringLiteral(name)) return false;
    if (name.text !== 'role' && name.text !== issuer.claim) continue;
    if (
      !ts.isPropertyAssignment(property) ||
      !ts.isStringLiteralLike(property.initializer) ||
      property.initializer.text !== required.get(name.text)
    )
      return false;
    required.delete(name.text);
  }
  return required.size === 0;
}

function usesIssuer(
  checker: ts.TypeChecker,
  receiver: ts.Expression | undefined,
  issuer: Issuer
): boolean {
  const value = constValue(checker, receiver);
  if (!value) return false;
  if (ts.isConditionalExpression(value))
    return (
      usesIssuer(checker, value.whenTrue, issuer) &&
      usesIssuer(checker, value.whenFalse, issuer)
    );
  if (
    !ts.isCallExpression(value) ||
    !importedCall(checker, value, scopedModule, 'createScopedClient')
  )
    return false;
  const token = constValue(checker, value.arguments[0]);
  return Boolean(
    token &&
      ts.isCallExpression(token) &&
      importedCall(checker, token, signerModule, 'signScopedSupabaseJwt') &&
      token.arguments.length === 1 &&
      hasClaims(token.arguments[0], issuer)
  );
}

function exactExports(file: ts.SourceFile, entry: string): boolean {
  const exported = file.statements.filter(
    (statement) =>
      ts.isExportDeclaration(statement) ||
      ts.isExportAssignment(statement) ||
      (ts.canHaveModifiers(statement) &&
        ts
          .getModifiers(statement)
          ?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword))
  );
  const declaration = exported[0];
  return (
    exported.length === 1 &&
    declaration !== undefined &&
    ts.isFunctionDeclaration(declaration) &&
    declaration.name?.text === entry &&
    declaration.body !== undefined &&
    !(ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Default)
  );
}

function analyzeSource(
  path: string,
  source: string,
  findings: Set<string>
): void {
  const entry = boundaries.get(path);
  const issuer = issuers.get(path);
  const file = parseEventPipelineTypeScriptSource(path, source);
  const checker = issuer && checkerFor(file);
  const add = (message: string) => findings.add(`${path}: Jumia R3 ${message}`);
  const inspectedRpcs = new Set<ts.Expression>();
  const observedRpcs = new Set<string>();
  if (entry) {
    if (eventPipelineProductionSurface.isIndependent(path, source))
      add('unexpected runtime entrypoint');
    if (
      !file.statements.some(
        (statement) =>
          ts.isImportDeclaration(statement) &&
          !statement.importClause &&
          ts.isStringLiteral(statement.moduleSpecifier) &&
          statement.moduleSpecifier.text === 'server-only'
      )
    )
      add('expected server-only marker');
    if (!exactExports(file, entry)) add('unreviewed export');
  }

  function visit(node: ts.Node): void {
    if (
      entry &&
      ts.isCallExpression(node) &&
      rpcCallable(node.expression, file, node)
    ) {
      const arg = node.arguments[0];
      const name = arg && resolveLexicalModuleSpecifier(arg, file, node);
      if (arg) inspectedRpcs.add(arg);
      if (!name || !checker || !issuer?.rpcs.includes(name)) {
        add(`unauthorized RPC ${name ?? '(unresolved)'}`);
      } else {
        observedRpcs.add(name);
        const callee = node.expression;
        const receiver =
          ts.isPropertyAccessExpression(callee) ||
          ts.isElementAccessExpression(callee)
            ? callee.expression
            : undefined;
        if (!usesIssuer(checker, receiver, issuer))
          add(`${name} must use the scoped ${issuer.role} issuer`);
      }
    }
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateExpression(node) ||
      (ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.PlusToken)
    ) {
      const text = resolveLexicalModuleSpecifier(node, file, node);
      if (text) {
        if (reservedRpcs.has(text) && !inspectedRpcs.has(node))
          add(`unauthorized RPC ${text}`);
        for (const rpc of reservedRpcs) {
          if (text.includes(`/rpc/${rpc}`)) add(`unauthorized RPC ${rpc}`);
        }
        for (const [owner, { role }] of issuers) {
          if (text === role && path !== owner)
            add(`unauthorized issuer role ${role}`);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  for (const rpc of issuer?.rpcs ?? []) {
    if (!observedRpcs.has(rpc)) add(`missing scoped RPC ${rpc}`);
  }
}

export function jumiaR3AuthorityFindings(
  sources: ReadonlyMap<string, string>
): string[] {
  const findings = new Set<string>();
  const graph = eventPipelineStaticModuleGraph.create(sources);
  // Follow additional test-named modules only when pulled into runtime code.
  const reachable = new Set(
    [...sources.keys()].filter((path) => !isTestSourcePath(path))
  );
  for (const path of reachable) {
    const source = sources.get(path);
    if (!source || path === 'apps/web/tools/events/jumia-r3-authority.ts')
      continue;
    const mentionsJumia = /jumia|\\[ux]/.test(source);
    if (
      boundaries.has(path) ||
      mentionsJumia ||
      isTestSourcePath(path) ||
      /\b(?:import\s*\(|require\b)|\.(?:test|spec)|test-fixtures\b/.test(source)
    ) {
      for (const specifier of graph.moduleReferences(path)) {
        const target = analyticsDeliveryModuleGraph.resolveLocalModule(
          path,
          specifier,
          sources
        );
        if (target && isTestSourcePath(target)) reachable.add(target);
        if (target && boundaries.has(target)) {
          if (path !== tick || target === tick)
            findings.add(`${path}: Jumia R3 unauthorized import of ${target}`);
        }
        const consumer = path === tick || path === page;
        if (consumer && issuerDependencies.has(target ?? specifier))
          findings.add(
            `${path}: Jumia R3 unauthorized issuer dependency ${specifier}`
          );
      }
    }
    if (boundaries.has(path) || mentionsJumia || /\brpc\b/.test(source))
      analyzeSource(path, source, findings);
  }
  return [...findings];
}
