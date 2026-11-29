import {
  type AstRecord,
  BROWSER_GLOBAL_ROOTS,
  DOM_BROWSER_ACCESSOR_PROPS,
  isAstNode,
  isReflectiveNamespace,
  resolvePropKeyName,
} from './cookie-source-ast-helpers';

export function collectPatternIdentifiers(
  pattern: unknown,
  out: Set<string>
): void {
  if (!isAstNode(pattern)) return;
  if (pattern.type === 'Identifier' && typeof pattern.name === 'string') {
    out.add(pattern.name);
    return;
  }
  for (const [k, v] of Object.entries(pattern)) {
    if (k === 'type' || k === 'start' || k === 'end') continue;
    if (Array.isArray(v)) {
      for (const item of v) collectPatternIdentifiers(item, out);
    } else {
      collectPatternIdentifiers(v, out);
    }
  }
}

export function isBrowserGlobalExpr(
  expr: unknown,
  browserGlobalRefs: ReadonlySet<string>,
  reflectiveRefs?: ReadonlySet<string>,
  constStrings?: ReadonlyMap<string, string>,
  browserReturningFns?: ReadonlySet<string>
): boolean {
  if (!isAstNode(expr)) return false;
  const recur = (sub: unknown): boolean =>
    isBrowserGlobalExpr(
      sub,
      browserGlobalRefs,
      reflectiveRefs,
      constStrings,
      browserReturningFns
    );
  if (expr.type === 'ThisExpression') return true;
  if (expr.type === 'Identifier' && typeof expr.name === 'string') {
    return (
      BROWSER_GLOBAL_ROOTS.has(expr.name) || browserGlobalRefs.has(expr.name)
    );
  }
  if (expr.type === 'ChainExpression' || expr.type === 'AwaitExpression') {
    return recur(
      expr.type === 'ChainExpression' ? expr.expression : expr.argument
    );
  }
  if (expr.type === 'ArrayExpression' && Array.isArray(expr.elements)) {
    return expr.elements.some((el) =>
      isAstNode(el) && el.type === 'SpreadElement'
        ? recur(el.argument)
        : recur(el)
    );
  }
  if (expr.type === 'ObjectExpression' && Array.isArray(expr.properties)) {
    return expr.properties.some((prop) => {
      if (!isAstNode(prop)) return false;
      if (prop.type === 'SpreadElement') return recur(prop.argument);
      if (prop.type !== 'Property' || !isAstNode(prop.value)) return false;
      return prop.value.type === 'ArrowFunctionExpression' ||
        prop.value.type === 'FunctionExpression'
        ? fnBodyReturnsBrowser(
            prop.value,
            browserGlobalRefs,
            reflectiveRefs ?? new Set(),
            constStrings ?? new Map(),
            browserReturningFns ?? new Set()
          )
        : recur(prop.value);
    });
  }
  if (expr.type === 'MemberExpression') {
    const prop = resolvePropKeyName(
      expr.property,
      Boolean(expr.computed),
      constStrings
    );
    if (prop && DOM_BROWSER_ACCESSOR_PROPS.has(prop)) return true;
    return recur(expr.object);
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
    if (recur(expr.callee)) return true;
    if (
      Array.isArray(expr.arguments) &&
      isAstNode(expr.callee) &&
      expr.callee.type === 'MemberExpression' &&
      isReflectiveNamespace(expr.callee.object, reflectiveRefs, constStrings)
    ) {
      return expr.arguments.some((a) => recur(a));
    }
    return false;
  }
  if (
    expr.type === 'LogicalExpression' ||
    expr.type === 'AssignmentExpression'
  ) {
    return recur(expr.left) || recur(expr.right);
  }
  if (expr.type === 'ConditionalExpression') {
    return recur(expr.consequent) || recur(expr.alternate);
  }
  if (expr.type === 'SequenceExpression' && Array.isArray(expr.expressions)) {
    return recur(expr.expressions.at(-1));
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

function isPropertyInstallingCallee(
  callee: unknown,
  reflectiveRefs: ReadonlySet<string>,
  constStrings: ReadonlyMap<string, string>
): boolean {
  if (!isAstNode(callee)) return false;
  if (callee.type === 'Identifier') return callee.name === '__export';
  if (
    callee.type === 'MemberExpression' &&
    isReflectiveNamespace(callee.object, reflectiveRefs, constStrings)
  ) {
    const m = resolvePropKeyName(
      callee.property,
      Boolean(callee.computed),
      constStrings
    );
    return m === 'assign' || m === 'defineProperty' || m === 'defineProperties';
  }
  return false;
}

export function propagateCallBrowserEdges(
  callNodes: readonly AstRecord[],
  fnDefs: ReadonlyMap<string, AstRecord>,
  browserGlobalRefs: Set<string>,
  reflectiveRefs: ReadonlySet<string>,
  constStrings: ReadonlyMap<string, string>,
  browserReturningFns: ReadonlySet<string>
): boolean {
  let changed = false;
  const isBrowser = (e: unknown): boolean =>
    isBrowserGlobalExpr(
      e,
      browserGlobalRefs,
      reflectiveRefs,
      constStrings,
      browserReturningFns
    );
  for (const call of callNodes) {
    const args = call.arguments as unknown[];
    if (
      args.length >= 2 &&
      isPropertyInstallingCallee(call.callee, reflectiveRefs, constStrings) &&
      isAstNode(args[0]) &&
      args[0].type === 'Identifier' &&
      typeof args[0].name === 'string' &&
      !browserGlobalRefs.has(args[0].name) &&
      args.slice(1).some((a) => isBrowser(a))
    ) {
      browserGlobalRefs.add(args[0].name);
      changed = true;
    }
    const calleeFn = isAstNode(call.callee)
      ? call.callee.type === 'Identifier' &&
        typeof call.callee.name === 'string'
        ? fnDefs.get(call.callee.name)
        : call.callee.type === 'ArrowFunctionExpression' ||
            call.callee.type === 'FunctionExpression'
          ? call.callee
          : undefined
      : undefined;
    if (calleeFn && Array.isArray(calleeFn.params)) {
      for (let i = 0; i < Math.min(args.length, calleeFn.params.length); i++) {
        if (!isBrowser(args[i])) continue;
        const ids = new Set<string>();
        collectPatternIdentifiers(calleeFn.params[i], ids);
        for (const id of ids) {
          if (!browserGlobalRefs.has(id)) {
            browserGlobalRefs.add(id);
            changed = true;
          }
        }
      }
    }
  }
  return changed;
}
