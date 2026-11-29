import {
  collectPatternIdentifiers,
  fnBodyReturnsBrowser,
  isBrowserGlobalExpr,
  propagateCallBrowserEdges,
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

export function collectModuleCookieBindings(
  ast: AstRecord
): ModuleCookieBindings {
  const safeConstObjects = new Map<string, AstRecord>();
  const constStringInits = new Map<string, AstRecord>();
  const constStrings = new Map<string, string>();
  const unsafeNames = new Set<string>();
  const declaredOnce = new Set<string>();
  const browserGlobalRefs = new Set<string>();
  const browserReturningFns = new Set<string>();
  const reflectiveRefs = new Set<string>();
  const reflectiveCallIds = new Set<string>();
  const valueEdges: { targetPattern: AstRecord; expr: AstRecord }[] = [];
  const fnDefs = new Map<string, AstRecord>();
  const callNodes: AstRecord[] = [];

  const markUnsafe = (name: string): void => {
    safeConstObjects.delete(name);
    constStringInits.delete(name);
    unsafeNames.add(name);
  };
  const markPatternUnsafe = (pat: unknown): void => {
    const ids = new Set<string>();
    collectPatternIdentifiers(pat, ids);
    for (const id of ids) markUnsafe(id);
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
      fnDefs.set(cur.id.name, cur);
    } else if (cur.type === 'CallExpression' && Array.isArray(cur.arguments)) {
      callNodes.push(cur);
    }
    if (cur.type === 'VariableDeclaration' && Array.isArray(cur.declarations)) {
      const canFold = cur.kind === 'const' || cur.kind === 'var';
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
            fnDefs.set(decl.id.name, decl.init);
          }
        }
        if (
          canFold &&
          isAstNode(decl.id) &&
          decl.id.type === 'Identifier' &&
          typeof decl.id.name === 'string' &&
          isAstNode(decl.init) &&
          !unsafeNames.has(decl.id.name) &&
          !declaredOnce.has(decl.id.name)
        ) {
          declaredOnce.add(decl.id.name);
          if (
            decl.init.type === 'ObjectExpression' &&
            isPureDataValueExpr(decl.init)
          ) {
            safeConstObjects.set(decl.id.name, decl.init);
          } else {
            constStringInits.set(decl.id.name, decl.init);
          }
        } else {
          markPatternUnsafe(decl.id);
        }
      }
    } else if (
      cur.type === 'AssignmentExpression' &&
      isAstNode(cur.left) &&
      isAstNode(cur.right)
    ) {
      markPatternUnsafe(cur.left);
      valueEdges.push({ targetPattern: cur.left, expr: cur.right });
    } else if (cur.type === 'UpdateExpression') {
      markPatternUnsafe(cur.argument);
    } else if (
      (cur.type === 'ForOfStatement' || cur.type === 'ForInStatement') &&
      isAstNode(cur.left)
    ) {
      if (
        cur.left.type === 'VariableDeclaration' &&
        Array.isArray(cur.left.declarations)
      ) {
        for (const d of cur.left.declarations) {
          if (isAstNode(d) && isAstNode(d.id)) {
            markPatternUnsafe(d.id);
            if (isAstNode(cur.right)) {
              valueEdges.push({ targetPattern: d.id, expr: cur.right });
            }
          }
        }
      } else {
        markPatternUnsafe(cur.left);
        if (isAstNode(cur.right)) {
          valueEdges.push({ targetPattern: cur.left, expr: cur.right });
        }
      }
    } else if (Array.isArray(cur.params)) {
      for (const param of cur.params) markPatternUnsafe(param);
    } else if (cur.type === 'CatchClause') {
      markPatternUnsafe(cur.param);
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
    let changed = propagateCallBrowserEdges(
      callNodes,
      fnDefs,
      browserGlobalRefs,
      reflectiveRefs,
      constStrings,
      browserReturningFns
    );
    for (const [name, fnNode] of fnDefs) {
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
      if (
        isBrowserGlobalExpr(
          expr,
          browserGlobalRefs,
          reflectiveRefs,
          constStrings,
          browserReturningFns
        )
      ) {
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
