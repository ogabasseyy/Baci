import {
  type AstRecord,
  BROWSER_GLOBAL_ROOTS,
  DOM_BROWSER_ACCESSOR_PROPS,
  isAstNode,
  isReflectiveNamespace,
  resolvePropKeyName,
} from './cookie-source-ast-helpers';

export function isBrowserGlobalExpr(
  expr: unknown,
  browserGlobalRefs: ReadonlySet<string>,
  reflectiveRefs?: ReadonlySet<string>,
  constStrings?: ReadonlyMap<string, string>,
  browserReturningFns?: ReadonlySet<string>
): boolean {
  if (!isAstNode(expr)) return false;
  if (expr.type === 'ThisExpression') return true;
  if (expr.type === 'Identifier' && typeof expr.name === 'string') {
    return (
      BROWSER_GLOBAL_ROOTS.has(expr.name) || browserGlobalRefs.has(expr.name)
    );
  }
  if (expr.type === 'ChainExpression' || expr.type === 'AwaitExpression') {
    const inner =
      expr.type === 'ChainExpression' ? expr.expression : expr.argument;
    return isBrowserGlobalExpr(
      inner,
      browserGlobalRefs,
      reflectiveRefs,
      constStrings,
      browserReturningFns
    );
  }
  if (expr.type === 'MemberExpression') {
    const prop = resolvePropKeyName(
      expr.property,
      Boolean(expr.computed),
      constStrings
    );
    if (prop && DOM_BROWSER_ACCESSOR_PROPS.has(prop)) return true;
    return isBrowserGlobalExpr(
      expr.object,
      browserGlobalRefs,
      reflectiveRefs,
      constStrings,
      browserReturningFns
    );
  }
  if (expr.type === 'CallExpression' || expr.type === 'NewExpression') {
    if (
      isAstNode(expr.callee) &&
      expr.callee.type === 'Identifier' &&
      typeof expr.callee.name === 'string' &&
      browserReturningFns?.has(expr.callee.name)
    ) {
      return true;
    }
    if (
      isBrowserGlobalExpr(
        expr.callee,
        browserGlobalRefs,
        reflectiveRefs,
        constStrings,
        browserReturningFns
      )
    ) {
      return true;
    }
    if (
      Array.isArray(expr.arguments) &&
      isAstNode(expr.callee) &&
      expr.callee.type === 'MemberExpression' &&
      isReflectiveNamespace(expr.callee.object, reflectiveRefs, constStrings)
    ) {
      return expr.arguments.some((a) =>
        isBrowserGlobalExpr(
          a,
          browserGlobalRefs,
          reflectiveRefs,
          constStrings,
          browserReturningFns
        )
      );
    }
    return false;
  }
  if (
    expr.type === 'LogicalExpression' ||
    expr.type === 'AssignmentExpression'
  ) {
    return (
      isBrowserGlobalExpr(
        expr.left,
        browserGlobalRefs,
        reflectiveRefs,
        constStrings,
        browserReturningFns
      ) ||
      isBrowserGlobalExpr(
        expr.right,
        browserGlobalRefs,
        reflectiveRefs,
        constStrings,
        browserReturningFns
      )
    );
  }
  if (expr.type === 'ConditionalExpression') {
    return (
      isBrowserGlobalExpr(
        expr.consequent,
        browserGlobalRefs,
        reflectiveRefs,
        constStrings,
        browserReturningFns
      ) ||
      isBrowserGlobalExpr(
        expr.alternate,
        browserGlobalRefs,
        reflectiveRefs,
        constStrings,
        browserReturningFns
      )
    );
  }
  if (expr.type === 'SequenceExpression' && Array.isArray(expr.expressions)) {
    return isBrowserGlobalExpr(
      expr.expressions.at(-1),
      browserGlobalRefs,
      reflectiveRefs,
      constStrings,
      browserReturningFns
    );
  }
  return false;
}

export function fnBodyReturnsBrowser(
  fnNode: AstRecord,
  browserRefs: ReadonlySet<string>,
  reflRefs: ReadonlySet<string>,
  consts: ReadonlyMap<string, string>,
  browserFns: ReadonlySet<string>
): boolean {
  const body = fnNode.body;
  if (!isAstNode(body)) return false;
  if (body.type !== 'BlockStatement') {
    return isBrowserGlobalExpr(body, browserRefs, reflRefs, consts, browserFns);
  }
  const stmts: AstRecord[] = [body];
  while (stmts.length > 0) {
    const cur = stmts.pop();
    if (!cur) continue;
    if (
      cur.type === 'ReturnStatement' &&
      isBrowserGlobalExpr(
        cur.argument,
        browserRefs,
        reflRefs,
        consts,
        browserFns
      )
    ) {
      return true;
    }
    if (
      cur !== body &&
      (cur.type === 'FunctionDeclaration' ||
        cur.type === 'FunctionExpression' ||
        cur.type === 'ArrowFunctionExpression')
    ) {
      continue;
    }
    for (const [k, v] of Object.entries(cur)) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      if (Array.isArray(v)) {
        for (const item of v) if (isAstNode(item)) stmts.push(item);
      } else if (isAstNode(v)) {
        stmts.push(v);
      }
    }
  }
  return false;
}
