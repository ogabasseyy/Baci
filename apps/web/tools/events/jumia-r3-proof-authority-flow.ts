import ts from '@typescript/typescript6';

// The proof issuer is deliberately not a generic dataflow problem. Its one
// allowed shape is an inline dispatch callback with single-use local authority.
export function createJumiaR3ProofAuthorityFlow(
  checker: ts.TypeChecker,
  file: ts.SourceFile
) {
  function symbol(node: ts.Identifier) {
    return ts.isShorthandPropertyAssignment(node.parent)
      ? checker.getShorthandAssignmentValueSymbol(node.parent)
      : checker.getSymbolAtLocation(node);
  }

  const references = new Map<ts.Symbol, ts.Identifier[]>();
  function visit(node: ts.Node): void {
    if (ts.isIdentifier(node)) {
      const binding = symbol(node);
      if (binding) {
        const refs = references.get(binding);
        if (refs) refs.push(node);
        else references.set(binding, [node]);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);

  function refs(name: ts.Identifier) {
    const binding = symbol(name);
    return binding ? (references.get(binding) ?? []) : [];
  }

  function onlyUse(name: ts.Identifier, use: ts.Identifier): boolean {
    const all = refs(name);
    return all.length === 2 && all.includes(name) && all.includes(use);
  }

  function variable(use: ts.Expression | undefined) {
    if (!use || !ts.isIdentifier(use)) return undefined;
    const declaration = symbol(use)?.valueDeclaration;
    if (
      !declaration ||
      !ts.isVariableDeclaration(declaration) ||
      !ts.isIdentifier(declaration.name) ||
      !(ts.getCombinedNodeFlags(declaration.parent) & ts.NodeFlags.Const) ||
      !declaration.initializer ||
      !onlyUse(declaration.name, use)
    )
      return undefined;
    return declaration;
  }

  function dispatchOwnsFetch(dispatch: ts.FunctionDeclaration): boolean {
    const builder = dispatch.parameters[1]?.name;
    if (!builder || !ts.isIdentifier(builder)) return false;
    const all = refs(builder);
    const use = all.find((reference) => reference !== builder);
    if (!use || all.length !== 2) return false;
    const call = use.parent;
    if (
      !ts.isCallExpression(call) ||
      call.expression !== use ||
      call.arguments.length !== 1
    )
      return false;
    const args = call.arguments[0];
    if (
      !args ||
      !ts.isObjectLiteralExpression(args) ||
      args.properties.length !== 4 ||
      !args.properties.every(ts.isShorthandPropertyAssignment)
    )
      return false;
    const fetch = args.properties.find(
      (field) => field.name.text === 'guardedFetch'
    );
    const owner = variable(fetch?.name);
    const block = owner?.parent.parent.parent;
    return Boolean(
      owner?.initializer &&
        ts.isArrowFunction(owner.initializer) &&
        block &&
        ts.isBlock(block) &&
        ts.isTryStatement(block.parent) &&
        block.parent.tryBlock === block &&
        block.parent.parent === dispatch.body
    );
  }

  function isPinnedFetch(
    use: ts.Expression | undefined,
    callback: ts.ArrowFunction
  ) {
    if (!use || !ts.isIdentifier(use)) return false;
    const call = callback.parent;
    if (
      !ts.isCallExpression(call) ||
      call.arguments.length !== 2 ||
      call.arguments[1] !== callback ||
      !ts.isIdentifier(call.expression)
    )
      return false;
    const dispatch = symbol(call.expression)?.valueDeclaration;
    if (
      !dispatch ||
      !ts.isFunctionDeclaration(dispatch) ||
      dispatch.parent !== file ||
      dispatch.name?.text !== 'dispatch' ||
      !dispatchOwnsFetch(dispatch)
    )
      return false;
    const parameter = callback.parameters[0];
    const binding = symbol(use)?.valueDeclaration;
    return Boolean(
      callback.parameters.length === 1 &&
        parameter &&
        !parameter.initializer &&
        ts.isObjectBindingPattern(parameter.name) &&
        binding &&
        ts.isBindingElement(binding) &&
        binding.parent === parameter.name &&
        ts.isIdentifier(binding.name) &&
        binding.name.text === 'guardedFetch' &&
        !binding.propertyName &&
        !binding.initializer &&
        !binding.dotDotDotToken &&
        onlyUse(binding.name, use)
    );
  }

  return function exactFlow(
    receiver: ts.Expression | undefined,
    call: ts.CallExpression
  ): boolean {
    if (!receiver || !ts.isIdentifier(receiver)) return false;
    const client = variable(receiver);
    const use = receiver.parent;
    if (
      !client ||
      !ts.isPropertyAccessExpression(use) ||
      use.name.text !== 'rpc' ||
      use.expression !== receiver ||
      use.questionDotToken ||
      !ts.isCallExpression(use.parent) ||
      use.parent.expression !== use ||
      use.parent.questionDotToken ||
      !ts.isReturnStatement(use.parent.parent)
    )
      return false;
    const block = client.parent.parent.parent;
    const callback = block.parent;
    if (
      !ts.isBlock(block) ||
      !ts.isArrowFunction(callback) ||
      callback.body !== block ||
      client.initializer !== call ||
      call.arguments.length !== 2
    )
      return false;
    const token = variable(call.arguments[0]);
    return Boolean(
      token &&
        token.parent.parent.parent === block &&
        use.parent.parent.parent === block &&
        isPinnedFetch(call.arguments[1], callback)
    );
  };
}
