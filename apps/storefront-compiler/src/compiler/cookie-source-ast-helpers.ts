import type { Node } from 'acorn';

export type AstRecord = Node & Record<string, unknown>;

const REFLECTIVE_GLOBALS: ReadonlySet<string> = new Set(['Object', 'Reflect']);
const GLOBAL_ROOTS: ReadonlySet<string> = new Set([
  'window',
  'self',
  'globalThis',
]);
export const BROWSER_GLOBAL_ROOTS: ReadonlySet<string> = new Set([
  'window',
  'self',
  'globalThis',
  'document',
  'Document',
  'HTMLDocument',
  'Window',
  'CookieStore',
  'frames',
  'top',
  'parent',
]);
export const REFLECTIVE_KEY_METHODS: ReadonlySet<string> = new Set([
  'get',
  'set',
  'has',
  'getOwnPropertyDescriptor',
  'defineProperty',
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

export function evalStaticString(
  node: unknown,
  constStrings?: ReadonlyMap<string, string>
): string | null {
  if (!isAstNode(node)) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  if (
    node.type === 'Identifier' &&
    typeof node.name === 'string' &&
    constStrings?.has(node.name)
  ) {
    return constStrings.get(node.name) ?? null;
  }
  if (
    node.type === 'TemplateLiteral' &&
    Array.isArray(node.expressions) &&
    Array.isArray(node.quasis) &&
    node.quasis.length === node.expressions.length + 1
  ) {
    let out = '';
    for (let i = 0; i < node.quasis.length; i++) {
      const q = node.quasis[i];
      const cooked = isAstNode(q)
        ? (q.value as { cooked?: unknown } | undefined)?.cooked
        : undefined;
      if (typeof cooked !== 'string') return null;
      out += cooked;
      if (i < node.expressions.length) {
        const part = evalStaticString(node.expressions[i], constStrings);
        if (part === null) return null;
        out += part;
      }
    }
    return out;
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = evalStaticString(node.left, constStrings);
    const right = evalStaticString(node.right, constStrings);
    return left !== null && right !== null ? left + right : null;
  }
  return null;
}

export function resolvePropKeyName(
  keyNode: unknown,
  computed: boolean,
  constStrings?: ReadonlyMap<string, string>
): string | null {
  if (!isAstNode(keyNode)) return null;
  if (
    !computed &&
    keyNode.type === 'Identifier' &&
    typeof keyNode.name === 'string'
  ) {
    return keyNode.name;
  }
  return evalStaticString(keyNode, constStrings);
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
      if (key === propName && isAstNode(prop.value)) return prop.value;
    }
  }
  return undefined;
}

export function isReflectiveNamespace(
  target: unknown,
  reflectiveRefs?: ReadonlySet<string>,
  constStrings?: ReadonlyMap<string, string>
): boolean {
  if (!isAstNode(target)) return false;
  if (target.type === 'Identifier' && typeof target.name === 'string') {
    return (
      REFLECTIVE_GLOBALS.has(target.name) ||
      Boolean(reflectiveRefs?.has(target.name))
    );
  }
  if (
    target.type === 'MemberExpression' &&
    isAstNode(target.object) &&
    target.object.type === 'Identifier' &&
    typeof target.object.name === 'string' &&
    GLOBAL_ROOTS.has(target.object.name)
  ) {
    const prop = resolvePropKeyName(
      target.property,
      Boolean(target.computed),
      constStrings
    );
    return Boolean(prop && REFLECTIVE_GLOBALS.has(prop));
  }
  return false;
}

export function isBrowserGlobalExpr(
  expr: unknown,
  browserGlobalRefs: ReadonlySet<string>,
  reflectiveRefs?: ReadonlySet<string>,
  constStrings?: ReadonlyMap<string, string>
): boolean {
  if (!isAstNode(expr)) return false;
  if (expr.type === 'ThisExpression') return true;
  if (expr.type === 'Identifier' && typeof expr.name === 'string') {
    return (
      BROWSER_GLOBAL_ROOTS.has(expr.name) || browserGlobalRefs.has(expr.name)
    );
  }
  if (expr.type === 'ChainExpression') {
    return isBrowserGlobalExpr(
      expr.expression,
      browserGlobalRefs,
      reflectiveRefs,
      constStrings
    );
  }
  if (expr.type === 'MemberExpression') {
    return isBrowserGlobalExpr(
      expr.object,
      browserGlobalRefs,
      reflectiveRefs,
      constStrings
    );
  }
  if (
    (expr.type === 'LogicalExpression' ||
      expr.type === 'AssignmentExpression') &&
    (isBrowserGlobalExpr(
      expr.left,
      browserGlobalRefs,
      reflectiveRefs,
      constStrings
    ) ||
      isBrowserGlobalExpr(
        expr.right,
        browserGlobalRefs,
        reflectiveRefs,
        constStrings
      ))
  ) {
    return true;
  }
  if (expr.type === 'ConditionalExpression') {
    return (
      isBrowserGlobalExpr(
        expr.consequent,
        browserGlobalRefs,
        reflectiveRefs,
        constStrings
      ) ||
      isBrowserGlobalExpr(
        expr.alternate,
        browserGlobalRefs,
        reflectiveRefs,
        constStrings
      )
    );
  }
  if (expr.type === 'SequenceExpression' && Array.isArray(expr.expressions)) {
    return isBrowserGlobalExpr(
      expr.expressions.at(-1),
      browserGlobalRefs,
      reflectiveRefs,
      constStrings
    );
  }
  if (
    expr.type === 'CallExpression' &&
    Array.isArray(expr.arguments) &&
    isAstNode(expr.callee) &&
    expr.callee.type === 'MemberExpression' &&
    isReflectiveNamespace(expr.callee.object, reflectiveRefs, constStrings)
  ) {
    return isBrowserGlobalExpr(
      expr.arguments[0],
      browserGlobalRefs,
      reflectiveRefs,
      constStrings
    );
  }
  return false;
}
