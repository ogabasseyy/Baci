import type { Node } from 'acorn';

export type AstRecord = Node & Record<string, unknown>;

const REFLECTIVE_GLOBALS: ReadonlySet<string> = new Set(['Object', 'Reflect']);
const GLOBAL_ROOTS: ReadonlySet<string> = new Set([
  'window',
  'self',
  'globalThis',
]);

export function isAstNode(value: unknown): value is AstRecord {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as { type?: unknown }).type === 'string' &&
    typeof (value as { start?: unknown }).start === 'number' &&
    typeof (value as { end?: unknown }).end === 'number'
  );
}

export function evalStaticString(node: unknown): string | null {
  if (!isAstNode(node)) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  if (
    node.type === 'TemplateLiteral' &&
    Array.isArray(node.expressions) &&
    node.expressions.length === 0 &&
    Array.isArray(node.quasis) &&
    node.quasis.length === 1 &&
    isAstNode(node.quasis[0]) &&
    typeof (node.quasis[0].value as { cooked?: unknown } | undefined)
      ?.cooked === 'string'
  ) {
    return (node.quasis[0].value as { cooked: string }).cooked;
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = evalStaticString(node.left);
    const right = evalStaticString(node.right);
    return left !== null && right !== null ? left + right : null;
  }
  return null;
}

export function resolvePropKeyName(
  keyNode: unknown,
  computed: boolean
): string | null {
  if (!isAstNode(keyNode)) return null;
  if (
    !computed &&
    keyNode.type === 'Identifier' &&
    typeof keyNode.name === 'string'
  ) {
    return keyNode.name;
  }
  return evalStaticString(keyNode);
}

export function isPureDataValueExpr(expr: unknown): boolean {
  if (!isAstNode(expr)) return false;
  if (expr.type === 'Literal') return true;
  if (
    expr.type === 'TemplateLiteral' &&
    Array.isArray(expr.expressions) &&
    expr.expressions.every((e) => isPureDataValueExpr(e))
  ) {
    return true;
  }
  if (expr.type === 'ArrayExpression' && Array.isArray(expr.elements)) {
    return expr.elements.every(
      (el) =>
        el === null ||
        (isAstNode(el) &&
          el.type !== 'SpreadElement' &&
          isPureDataValueExpr(el))
    );
  }
  if (expr.type === 'ObjectExpression' && Array.isArray(expr.properties)) {
    return expr.properties.every((prop) => {
      if (
        !isAstNode(prop) ||
        prop.type !== 'Property' ||
        prop.kind !== 'init'
      ) {
        return false;
      }
      const keyName = resolvePropKeyName(prop.key, Boolean(prop.computed));
      if (
        keyName === '__proto__' ||
        (Boolean(prop.computed) && keyName === null)
      ) {
        return false;
      }
      return isPureDataValueExpr(prop.value);
    });
  }
  return false;
}

export function isPlainApplicationDataExpr(
  expr: unknown,
  safeConstObjects: ReadonlyMap<string, AstRecord>
): boolean {
  if (!isAstNode(expr)) return false;
  if (expr.type === 'ObjectExpression' || expr.type === 'ArrayExpression') {
    return isPureDataValueExpr(expr);
  }
  return (
    expr.type === 'Identifier' &&
    typeof expr.name === 'string' &&
    safeConstObjects.has(expr.name)
  );
}

export function resolveSafeObjectInitProperty(
  initExpr: unknown,
  propName: string,
  safeConstObjects: ReadonlyMap<string, AstRecord>
): AstRecord | undefined {
  if (!isAstNode(initExpr)) return undefined;
  const objNode =
    initExpr.type === 'Identifier' && typeof initExpr.name === 'string'
      ? safeConstObjects.get(initExpr.name)
      : initExpr.type === 'ObjectExpression' && isPureDataValueExpr(initExpr)
        ? initExpr
        : undefined;
  if (!objNode || !Array.isArray(objNode.properties)) return undefined;
  for (let i = objNode.properties.length - 1; i >= 0; i--) {
    const prop = objNode.properties[i];
    if (isAstNode(prop) && prop.type === 'Property' && prop.kind === 'init') {
      const key = resolvePropKeyName(prop.key, Boolean(prop.computed));
      if (key === propName && isAstNode(prop.value)) {
        return prop.value;
      }
    }
  }
  return undefined;
}

export function isReflectiveNamespace(target: unknown): boolean {
  if (!isAstNode(target)) return false;
  if (target.type === 'Identifier' && typeof target.name === 'string') {
    return REFLECTIVE_GLOBALS.has(target.name);
  }
  if (
    target.type === 'MemberExpression' &&
    isAstNode(target.object) &&
    target.object.type === 'Identifier' &&
    typeof target.object.name === 'string' &&
    GLOBAL_ROOTS.has(target.object.name)
  ) {
    const prop = resolvePropKeyName(target.property, Boolean(target.computed));
    return Boolean(prop && REFLECTIVE_GLOBALS.has(prop));
  }
  return false;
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

export function collectSafeConstPlainObjects(
  ast: AstRecord
): Map<string, AstRecord> {
  const safeConsts = new Map<string, AstRecord>();
  const unsafeNames = new Set<string>();
  const markUnsafe = (name: string): void => {
    safeConsts.delete(name);
    unsafeNames.add(name);
  };
  const stack: AstRecord[] = [ast];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur) continue;
    if (cur.type === 'VariableDeclaration' && Array.isArray(cur.declarations)) {
      const isConst = cur.kind === 'const';
      for (const decl of cur.declarations) {
        if (!isAstNode(decl)) continue;
        if (
          isConst &&
          isAstNode(decl.id) &&
          decl.id.type === 'Identifier' &&
          typeof decl.id.name === 'string' &&
          isAstNode(decl.init) &&
          decl.init.type === 'ObjectExpression' &&
          isPureDataValueExpr(decl.init) &&
          !unsafeNames.has(decl.id.name)
        ) {
          safeConsts.set(decl.id.name, decl.init);
        } else {
          const ids = new Set<string>();
          collectPatternIdentifiers(decl.id, ids);
          for (const id of ids) markUnsafe(id);
        }
      }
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
  return safeConsts;
}
