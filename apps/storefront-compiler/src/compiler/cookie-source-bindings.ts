import {
  fnBodyReturnsBrowser,
  isBrowserGlobalExpr,
} from './cookie-browser-expr';
import {
  type AstRecord,
  evalStaticString,
  isAstNode,
  isPureDataValueExpr,
  isReflectiveNamespace,
  REFLECTIVE_KEY_METHODS,
  resolvePropKeyName,
} from './cookie-source-ast-helpers';

export { isBrowserGlobalExpr };

export interface ModuleCookieBindings {
  safeConstObjects: Map<string, AstRecord>;
  constStrings: Map<string, string>;
  browserGlobalRefs: Set<string>;
  browserReturningFns: Set<string>;
  reflectiveRefs: Set<string>;
  reflectiveCallIds: Set<string>;
}

function collectPatternIdentifiers(pattern: unknown, out: Set<string>): void {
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

export function collectModuleCookieBindings(
  ast: AstRecord
): ModuleCookieBindings {
  const safeConstObjects = new Map<string, AstRecord>();
  const constStringInits = new Map<string, AstRecord>();
  const constStrings = new Map<string, string>();
  const unsafeNames = new Set<string>();
  const browserGlobalRefs = new Set<string>();
  const browserReturningFns = new Set<string>();
  const reflectiveRefs = new Set<string>();
  const reflectiveCallIds = new Set<string>();
  const valueEdges: { targetPattern: AstRecord; expr: AstRecord }[] = [];
  const fnDefs: { name: string; fnNode: AstRecord }[] = [];

  const markUnsafe = (name: string): void => {
    safeConstObjects.delete(name);
    constStringInits.delete(name);
    unsafeNames.add(name);
  };

  const stack: AstRecord[] = [ast];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur) continue;
    if (
      cur.type === 'FunctionDeclaration' &&
      isAstNode(cur.id) &&
      typeof cur.id.name === 'string'
    ) {
      fnDefs.push({ name: cur.id.name, fnNode: cur });
    }
    if (cur.type === 'VariableDeclaration' && Array.isArray(cur.declarations)) {
      const isConst = cur.kind === 'const';
      for (const decl of cur.declarations) {
        if (!isAstNode(decl)) continue;
        if (isAstNode(decl.id) && isAstNode(decl.init)) {
          valueEdges.push({ targetPattern: decl.id, expr: decl.init });
          if (
            decl.id.type === 'Identifier' &&
            typeof decl.id.name === 'string' &&
            (decl.init.type === 'ArrowFunctionExpression' ||
              decl.init.type === 'FunctionExpression')
          ) {
            fnDefs.push({ name: decl.id.name, fnNode: decl.init });
          }
        }
        if (
          isConst &&
          isAstNode(decl.id) &&
          decl.id.type === 'Identifier' &&
          typeof decl.id.name === 'string' &&
          isAstNode(decl.init) &&
          !unsafeNames.has(decl.id.name) &&
          !constStringInits.has(decl.id.name) &&
          !safeConstObjects.has(decl.id.name)
        ) {
          if (
            decl.init.type === 'ObjectExpression' &&
            isPureDataValueExpr(decl.init)
          ) {
            safeConstObjects.set(decl.id.name, decl.init);
          } else {
            constStringInits.set(decl.id.name, decl.init);
          }
        } else {
          const ids = new Set<string>();
          collectPatternIdentifiers(decl.id, ids);
          for (const id of ids) markUnsafe(id);
        }
      }
    } else if (
      cur.type === 'AssignmentExpression' &&
      isAstNode(cur.left) &&
      isAstNode(cur.right)
    ) {
      const ids = new Set<string>();
      collectPatternIdentifiers(cur.left, ids);
      for (const id of ids) markUnsafe(id);
      valueEdges.push({ targetPattern: cur.left, expr: cur.right });
    } else if (cur.type === 'UpdateExpression' && isAstNode(cur.argument)) {
      const ids = new Set<string>();
      collectPatternIdentifiers(cur.argument, ids);
      for (const id of ids) markUnsafe(id);
    } else if (Array.isArray(cur.params)) {
      const ids = new Set<string>();
      for (const param of cur.params) collectPatternIdentifiers(param, ids);
      for (const id of ids) markUnsafe(id);
    } else if (cur.type === 'CatchClause') {
      const ids = new Set<string>();
      collectPatternIdentifiers(cur.param, ids);
      for (const id of ids) markUnsafe(id);
    } else if (
      (cur.type === 'ImportSpecifier' ||
        cur.type === 'ImportDefaultSpecifier' ||
        cur.type === 'ImportNamespaceSpecifier') &&
      isAstNode(cur.local) &&
      typeof cur.local.name === 'string'
    ) {
      markUnsafe(cur.local.name);
    }

    for (const [k, v] of Object.entries(cur)) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      if (Array.isArray(v)) {
        for (const item of v) if (isAstNode(item)) stack.push(item);
      } else if (isAstNode(v)) {
        stack.push(v);
      }
    }
  }

  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (const [name, initNode] of constStringInits) {
      if (constStrings.has(name)) continue;
      const val = evalStaticString(initNode, constStrings);
      if (val !== null) {
        constStrings.set(name, val);
        changed = true;
      }
    }
    if (!changed) break;
  }

  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (const { name, fnNode } of fnDefs) {
      if (
        !browserReturningFns.has(name) &&
        fnBodyReturnsBrowser(
          fnNode,
          browserGlobalRefs,
          reflectiveRefs,
          constStrings,
          browserReturningFns
        )
      ) {
        browserReturningFns.add(name);
        changed = true;
      }
    }
    for (const { targetPattern, expr } of valueEdges) {
      const exprIsRefl = isReflectiveNamespace(
        expr,
        reflectiveRefs,
        constStrings
      );
      const exprIsBrowser = isBrowserGlobalExpr(
        expr,
        browserGlobalRefs,
        reflectiveRefs,
        constStrings,
        browserReturningFns
      );
      if (exprIsBrowser) {
        const ids = new Set<string>();
        collectPatternIdentifiers(targetPattern, ids);
        for (const id of ids) {
          if (!browserGlobalRefs.has(id)) {
            browserGlobalRefs.add(id);
            changed = true;
          }
        }
      }
      if (
        targetPattern.type === 'Identifier' &&
        typeof targetPattern.name === 'string'
      ) {
        if (exprIsRefl && !reflectiveRefs.has(targetPattern.name)) {
          reflectiveRefs.add(targetPattern.name);
          changed = true;
        }
        if (
          expr.type === 'MemberExpression' &&
          isReflectiveNamespace(expr.object, reflectiveRefs, constStrings)
        ) {
          const m = resolvePropKeyName(
            expr.property,
            Boolean(expr.computed),
            constStrings
          );
          if (
            m &&
            REFLECTIVE_KEY_METHODS.has(m) &&
            !reflectiveCallIds.has(targetPattern.name)
          ) {
            reflectiveCallIds.add(targetPattern.name);
            changed = true;
          }
        }
      } else if (
        exprIsRefl &&
        targetPattern.type === 'ObjectPattern' &&
        Array.isArray(targetPattern.properties)
      ) {
        for (const prop of targetPattern.properties) {
          if (!isAstNode(prop) || prop.type !== 'Property') continue;
          const kName = resolvePropKeyName(
            prop.key,
            Boolean(prop.computed),
            constStrings
          );
          if (!kName || !REFLECTIVE_KEY_METHODS.has(kName)) continue;
          const ids = new Set<string>();
          collectPatternIdentifiers(prop.value, ids);
          for (const id of ids) {
            if (!reflectiveCallIds.has(id)) {
              reflectiveCallIds.add(id);
              changed = true;
            }
          }
        }
      }
    }
    if (!changed) break;
  }

  return {
    safeConstObjects,
    constStrings,
    browserGlobalRefs,
    browserReturningFns,
    reflectiveRefs,
    reflectiveCallIds,
  };
}
