import ts from '@typescript/typescript6';
import { jumiaR3ClaimScopeAuthority } from './jumia-r3-claim-scope-authority';
import { createJumiaR3ProofAuthorityFlow } from './jumia-r3-proof-authority-flow';

type Policy = Readonly<{
  role: string;
  claim: string;
  contexts: readonly string[];
  audience?: string;
  extraClaim?: string;
  claimScope?: true;
}>;
const signerModule = '@/lib/supabase/scoped-jwt';
const scopedModule = '@/lib/supabase/scoped';
const signerName = 'signScopedSupabaseJwt';
const scopedName = 'createScopedClient';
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

function imported(
  checker: ts.TypeChecker,
  expression: ts.Expression,
  specifier: string,
  name: string
): boolean {
  const declaration =
    checker.getSymbolAtLocation(expression)?.declarations?.[0];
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

function claims(
  checker: ts.TypeChecker,
  payload: ts.Expression | undefined,
  policy: Policy,
  wire: ts.Expression | undefined
): string | undefined {
  if (!payload || !ts.isObjectLiteralExpression(payload)) return undefined;
  const fields = new Map<string, ts.Expression>();
  for (const property of payload.properties) {
    if (
      !ts.isPropertyAssignment(property) &&
      !ts.isShorthandPropertyAssignment(property)
    )
      return undefined;
    const { name } = property;
    if (!ts.isIdentifier(name) && !ts.isStringLiteral(name)) return undefined;
    // Preserve prior quota/scheduler behavior for unrelated JWT fields.
    if (!policy.audience && name.text !== 'role' && name.text !== policy.claim)
      continue;
    if (fields.has(name.text)) return undefined;
    fields.set(
      name.text,
      ts.isPropertyAssignment(property) ? property.initializer : name
    );
  }
  const literal = (name: string) => {
    const value = fields.get(name);
    return value && ts.isStringLiteralLike(value) ? value.text : undefined;
  };
  const context = literal(policy.claim);
  if (
    literal('role') !== policy.role ||
    !context ||
    !policy.contexts.includes(context)
  )
    return undefined;
  if (policy.audience) {
    if (
      literal('aud') !== policy.audience ||
      !jumiaR3ClaimScopeAuthority.hasExactFields(policy, fields) ||
      (policy.claimScope &&
        !jumiaR3ClaimScopeAuthority.matches(checker, wire, fields, {
          constant: (node) => constValue(checker, node),
          randomUUID: (node) =>
            imported(checker, node, 'node:crypto', 'randomUUID'),
        }))
    )
      return undefined;
  }
  return context;
}

type Issued = { contexts: string[]; calls: ts.CallExpression[] };
const combine = (
  left: Issued | undefined,
  right: Issued | undefined
): Issued | undefined =>
  left && right
    ? {
        contexts: [...left.contexts, ...right.contexts],
        calls: [...left.calls, ...right.calls],
      }
    : undefined;

function create(file: ts.SourceFile) {
  const checker = checkerFor(file);
  let exactProofFlow:
    | ReturnType<typeof createJumiaR3ProofAuthorityFlow>
    | undefined;
  const credited = new Set<ts.CallExpression>();
  function tokens(
    input: ts.Expression | undefined,
    policy: Policy,
    wire: ts.Expression | undefined
  ): Issued | undefined {
    const token = constValue(checker, input);
    if (token && ts.isConditionalExpression(token) && policy.audience)
      return combine(
        tokens(token.whenTrue, policy, wire),
        tokens(token.whenFalse, policy, wire)
      );
    if (
      !token ||
      !ts.isCallExpression(token) ||
      !imported(checker, token.expression, signerModule, signerName) ||
      token.arguments.length !== 1
    )
      return undefined;
    const context = claims(checker, token.arguments[0], policy, wire);
    return context ? { contexts: [context], calls: [token] } : undefined;
  }

  function client(
    input: ts.Expression | undefined,
    policy: Policy,
    wire: ts.Expression | undefined
  ): Issued | undefined {
    const value = constValue(checker, input);
    if (value && ts.isConditionalExpression(value))
      return combine(
        client(value.whenTrue, policy, wire),
        client(value.whenFalse, policy, wire)
      );
    if (
      !value ||
      !ts.isCallExpression(value) ||
      !imported(checker, value.expression, scopedModule, scopedName)
    )
      return undefined;
    if (policy.audience && !policy.claimScope) {
      exactProofFlow ??= createJumiaR3ProofAuthorityFlow(checker, file);
      if (!exactProofFlow(input, value)) return undefined;
    }
    const result = tokens(value.arguments[0], policy, wire);
    return (
      result && { contexts: result.contexts, calls: [...result.calls, value] }
    );
  }

  function check(
    input: ts.Expression | undefined,
    policy: Policy,
    wire?: ts.Expression
  ): string[] | undefined {
    const result = client(input, policy, wire);
    if (result) for (const call of result.calls) credited.add(call);
    return result?.contexts;
  }

  function hasUncreditedAuthority(): boolean {
    function visit(node: ts.Node): boolean | undefined {
      if (
        ts.isIdentifier(node) &&
        !ts.isImportSpecifier(node.parent) &&
        (imported(checker, node, signerModule, signerName) ||
          imported(checker, node, scopedModule, scopedName)) &&
        !(
          ts.isCallExpression(node.parent) &&
          node.parent.expression === node &&
          credited.has(node.parent)
        )
      )
        return true;
      return node.forEachChild(visit);
    }
    return visit(file) === true;
  }
  return { check, hasUncreditedAuthority };
}

function exactNamedImport(
  node: ts.Node,
  specifier: string,
  name: string
): boolean {
  if (
    !ts.isImportDeclaration(node) ||
    !ts.isStringLiteral(node.moduleSpecifier) ||
    node.moduleSpecifier.text !== specifier
  )
    return false;
  const clause = node.importClause;
  const bindings = clause?.namedBindings;
  if (
    !clause ||
    clause.isTypeOnly ||
    clause.name ||
    !bindings ||
    !ts.isNamedImports(bindings)
  )
    return false;
  const [entry] = bindings.elements;
  return (
    bindings.elements.length === 1 &&
    !!entry &&
    !entry.isTypeOnly &&
    !entry.propertyName &&
    entry.name.text === name
  );
}

function hasUseClient(file: ts.SourceFile): boolean {
  for (const statement of file.statements) {
    if (
      !ts.isExpressionStatement(statement) ||
      !ts.isStringLiteral(statement.expression)
    )
      return false;
    if (statement.expression.text === 'use client') return true;
  }
  return false;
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

function proofDependencyIsExact(node: ts.Node, specifier: string): boolean {
  if (specifier === signerModule)
    return exactNamedImport(node, specifier, signerName);
  if (specifier === scopedModule)
    return exactNamedImport(node, specifier, scopedName);
  return true;
}

function proofCapabilityFromSpecifier(specifier: string): string | undefined {
  return /(?:^|\/)(jumia-preflight-proof-rpc|run-jumia-preflight-proof-job)(?:\.[cm]?[jt]sx?)?(?:[?#].*)?$/.exec(
    specifier
  )?.[1];
}

export const jumiaR3IssuerInspection = {
  create,
  exactExports,
  exactNamedImport,
  hasUseClient,
  proofCapabilityFromSpecifier,
  proofDependencyIsExact,
};
