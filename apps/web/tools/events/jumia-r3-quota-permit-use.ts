import ts from '@typescript/typescript6';
import { jumiaR3IssuerInspection } from './jumia-r3-issuer-inspection';

const retainedDestinationMethod = 'getRetainedDestinationShops';

function identifier(node: ts.Node | undefined, name: string): boolean {
  return !!node && ts.isIdentifier(node) && node.text === name;
}

function checkerFor(file: ts.SourceFile): ts.TypeChecker {
  const options = { noResolve: true, noLib: true, types: [] };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (path) => (path === file.fileName ? file : undefined);
  return ts.createProgram([file.fileName], options, host).getTypeChecker();
}

function constInitializer(checker: ts.TypeChecker, name: ts.Identifier) {
  const binding = checker.getSymbolAtLocation(name)?.valueDeclaration;
  if (
    binding &&
    ts.isVariableDeclaration(binding) &&
    ts.getCombinedNodeFlags(binding.parent) & ts.NodeFlags.Const
  )
    return binding.initializer;
}

function isRequest(
  checker: ts.TypeChecker,
  node: ts.Node | undefined,
  request: ts.ParameterDeclaration
) {
  return (
    !!node &&
    ts.isIdentifier(node) &&
    checker.getSymbolAtLocation(node)?.valueDeclaration === request
  );
}

function authorizesDestination(
  checker: ts.TypeChecker,
  client: ts.Identifier,
  request: ts.ParameterDeclaration
) {
  const clientSource = constInitializer(checker, client);
  if (
    !clientSource ||
    !ts.isPropertyAccessExpression(clientSource) ||
    clientSource.name.text !== 'client' ||
    !ts.isIdentifier(clientSource.expression)
  )
    return false;
  const auth = constInitializer(checker, clientSource.expression);
  const name = 'authorizeJumiaMetadata';
  if (
    !auth ||
    !ts.isAwaitExpression(auth) ||
    !ts.isCallExpression(auth.expression)
  )
    return false;
  const call = auth.expression;
  const binding = checker.getSymbolAtLocation(call.expression)
    ?.declarations?.[0];
  return (
    !!binding &&
    ts.isImportSpecifier(binding) &&
    call.arguments.length === 2 &&
    isRequest(checker, call.arguments[0], request) &&
    call.arguments[1]?.kind === ts.SyntaxKind.TrueKeyword &&
    jumiaR3IssuerInspection.exactNamedImport(
      binding.parent.parent.parent,
      '@/lib/jumia/metadata-request',
      name
    )
  );
}

function explicitDestinationEnvironment(
  checker: ts.TypeChecker,
  expression: ts.Expression
): boolean {
  if (
    !ts.isPropertyAccessExpression(expression) ||
    expression.questionDotToken ||
    expression.name.text !== 'JUMIA_ENVIRONMENT'
  )
    return false;
  const env = expression.expression;
  return (
    ts.isPropertyAccessExpression(env) &&
    !env.questionDotToken &&
    env.name.text === 'env' &&
    identifier(env.expression, 'process') &&
    !checker.getSymbolAtLocation(env.expression)
  );
}

function destinationUse(
  file: ts.SourceFile,
  node: ts.Identifier,
  request: ts.ParameterDeclaration | undefined
): boolean {
  const property = node.parent;
  if (
    !request ||
    !ts.isPropertyAssignment(property) ||
    !identifier(property.name, 'reserveVendorSlot') ||
    property.initializer !== node ||
    !ts.isObjectLiteralExpression(property.parent)
  )
    return false;
  const options = property.parent;
  const call = options.parent;
  const checker = checkerFor(file);
  return (
    ts.isCallExpression(call) &&
    ts.isPropertyAccessExpression(call.expression) &&
    ts.isIdentifier(call.expression.expression) &&
    authorizesDestination(checker, call.expression.expression, request) &&
    call.expression.name.text === retainedDestinationMethod &&
    call.arguments.length === 1 &&
    call.arguments[0] === options &&
    options.properties.length === 3 &&
    options.properties.some(
      (entry) =>
        ts.isPropertyAssignment(entry) &&
        identifier(entry.name, 'environment') &&
        explicitDestinationEnvironment(checker, entry.initializer)
    ) &&
    options.properties.some(
      (entry) =>
        ts.isPropertyAssignment(entry) &&
        identifier(entry.name, 'signal') &&
        ts.isPropertyAccessExpression(entry.initializer) &&
        isRequest(checker, entry.initializer.expression, request) &&
        entry.initializer.name.text === 'signal'
    )
  );
}

function freshUse(node: ts.Identifier): ts.Identifier | undefined {
  const call = node.parent;
  if (!ts.isCallExpression(call) || call.expression !== node) return;
  const [options] = call.arguments;
  if (
    call.arguments.length !== 1 ||
    !options ||
    !ts.isObjectLiteralExpression(options) ||
    options.properties.length !== 2 ||
    !['deadline', 'signal'].every((name) =>
      options.properties.some(
        (entry) =>
          ts.isShorthandPropertyAssignment(entry) && entry.name.text === name
      )
    ) ||
    !ts.isAwaitExpression(call.parent) ||
    !ts.isVariableDeclaration(call.parent.parent) ||
    !ts.isIdentifier(call.parent.parent.name)
  )
    return;
  return call.parent.parent.name;
}

function identifiers(file: ts.SourceFile, name: string): ts.Identifier[] {
  const seen: ts.Identifier[] = [];
  function visit(node: ts.Node) {
    if (ts.isIdentifier(node) && node.text === name) seen.push(node);
    ts.forEachChild(node, visit);
  }
  visit(file);
  return seen;
}

function validPermitUse(
  file: ts.SourceFile,
  reserve: string,
  freshDiscoveryExport?: string
): boolean {
  const uses = identifiers(file, reserve).filter(
    ({ parent }) => !ts.isImportSpecifier(parent)
  );
  const [use] = uses;
  if (uses.length !== 1 || !use) return false;
  const fn = ts.findAncestor(use, ts.isFunctionLike);
  if (!fn || !ts.isFunctionDeclaration(fn)) return false;
  if (!freshDiscoveryExport)
    return (
      identifier(fn.name, 'GET') && destinationUse(file, use, fn.parameters[0])
    );
  if (!identifier(fn.name, freshDiscoveryExport)) return false;
  const permit = freshUse(use);
  if (!permit) return false;
  let consumes = 0;
  return (
    identifiers(file, permit.text).every((reference) => {
      if (reference === permit) return true;
      const node = reference.parent;
      if (
        ts.isPropertyAccessExpression(node) &&
        node.expression === reference &&
        node.name.text === 'consume' &&
        ts.isCallExpression(node.parent) &&
        node.parent.expression === node &&
        node.parent.arguments.length === 0
      ) {
        consumes++;
        return true;
      }
      return (
        ts.isPrefixUnaryExpression(node) &&
        node.operator === ts.SyntaxKind.ExclamationToken
      );
    }) && consumes === 1
  );
}

export const jumiaR3QuotaPermitUse = {
  validPermitUse,
  identifier,
  retainedDestinationMethod,
};
