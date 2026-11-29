import { parse } from 'acorn';
import { transformSync } from 'esbuild';
import { StorefrontCompilerError } from './closed-graph-plugin';
import {
  type AstRecord,
  collectSafeConstPlainObjects,
  evalStaticString,
  isAstNode,
  isPlainApplicationDataExpr,
  isReflectiveNamespace,
  resolvePropKeyName,
  resolveSafeObjectInitProperty,
} from './cookie-source-ast-helpers';

const FORBIDDEN_COOKIE_NAMES: ReadonlySet<string> = new Set([
  'cookie',
  'cookieStore',
]);
const REFLECTIVE_METHODS: ReadonlySet<string> = new Set([
  'get',
  'set',
  'getOwnPropertyDescriptor',
  'defineProperty',
]);

export function assertNoMerchantCookieAccess(
  filePath: string,
  source: string,
  loader: 'tsx' | 'ts' | 'jsx' | 'js'
): void {
  let jsCode: string;
  try {
    jsCode = transformSync(source, {
      loader,
      format: 'esm',
      jsx: 'transform',
      target: 'esnext',
      sourcefile: filePath,
    }).code;
  } catch (error) {
    throw new StorefrontCompilerError(
      'GRAPH_ESCAPE_BLOCKED',
      error instanceof Error
        ? `Invalid merchant source syntax in "${filePath}": ${error.message}`
        : `Invalid merchant source syntax in "${filePath}"`
    );
  }
  if (jsCode.trim().length === 0) return;

  let ast: AstRecord;
  try {
    ast = parse(jsCode, {
      ecmaVersion: 'latest',
      sourceType: 'module',
    }) as unknown as AstRecord;
  } catch (error) {
    throw new StorefrontCompilerError(
      'GRAPH_ESCAPE_BLOCKED',
      error instanceof Error
        ? `Failed to parse merchant module "${filePath}": ${error.message}`
        : `Failed to parse merchant module "${filePath}"`
    );
  }

  const safePlainObjects = collectSafeConstPlainObjects(ast);
  const fail = (detail: string): never => {
    throw new StorefrontCompilerError(
      'GRAPH_ESCAPE_BLOCKED',
      `Prohibited cookie access (${detail}) in merchant module "${filePath}"`
    );
  };

  const stack: {
    node: AstRecord;
    nonRefId?: boolean;
    patternInit?: unknown;
  }[] = [{ node: ast }];
  while (stack.length > 0) {
    const entry = stack.pop();
    if (!entry) continue;
    const { node, nonRefId, patternInit } = entry;
    const isSafePattern = isPlainApplicationDataExpr(
      patternInit,
      safePlainObjects
    );

    if (
      node.type === 'Identifier' &&
      !nonRefId &&
      node.name === 'cookieStore'
    ) {
      fail('cookieStore identifier');
    }
    if (node.type === 'MemberExpression') {
      const prop = resolvePropKeyName(node.property, Boolean(node.computed));
      if (
        prop &&
        FORBIDDEN_COOKIE_NAMES.has(prop) &&
        !(
          prop === 'cookie' &&
          isPlainApplicationDataExpr(node.object, safePlainObjects)
        )
      ) {
        fail(`.${prop} member access`);
      }
    }
    if (node.type === 'ObjectPattern' && Array.isArray(node.properties)) {
      for (const prop of node.properties) {
        if (!isAstNode(prop)) continue;
        if (prop.type === 'Property') {
          const propName = resolvePropKeyName(prop.key, Boolean(prop.computed));
          if (
            propName &&
            FORBIDDEN_COOKIE_NAMES.has(propName) &&
            !isSafePattern
          ) {
            fail(`{ ${propName} } destructuring`);
          }
          if (isAstNode(prop.key)) {
            stack.push({ node: prop.key, nonRefId: !prop.computed });
          }
          if (isAstNode(prop.value)) {
            const nestedInit =
              propName && isSafePattern
                ? resolveSafeObjectInitProperty(
                    patternInit,
                    propName,
                    safePlainObjects
                  )
                : undefined;
            stack.push({ node: prop.value, patternInit: nestedInit });
          }
        } else {
          stack.push({ node: prop });
        }
      }
      continue;
    }
    if (
      node.type === 'BinaryExpression' &&
      node.operator === 'in' &&
      !isPlainApplicationDataExpr(node.right, safePlainObjects)
    ) {
      const lhs = evalStaticString(node.left);
      if (lhs && FORBIDDEN_COOKIE_NAMES.has(lhs)) fail(`"${lhs}" in operator`);
    }
    if (
      node.type === 'CallExpression' &&
      Array.isArray(node.arguments) &&
      isAstNode(node.callee) &&
      node.callee.type === 'MemberExpression' &&
      isReflectiveNamespace(node.callee.object)
    ) {
      const method = resolvePropKeyName(
        node.callee.property,
        Boolean(node.callee.computed)
      );
      if (method && REFLECTIVE_METHODS.has(method)) {
        for (const arg of node.arguments) {
          const strVal = evalStaticString(arg);
          if (strVal && FORBIDDEN_COOKIE_NAMES.has(strVal)) {
            fail(`${method}("${strVal}") reflective access`);
          }
        }
      }
    }

    for (const [key, field] of Object.entries(node)) {
      if (key === 'type' || key === 'start' || key === 'end') continue;
      const isNonRefKey =
        ((node.type === 'Property' || node.type === 'MethodDefinition') &&
          key === 'key' &&
          !node.computed) ||
        (node.type === 'MemberExpression' &&
          key === 'property' &&
          !node.computed);
      const childPatternInit =
        node.type === 'VariableDeclarator' && key === 'id'
          ? node.init
          : node.type === 'AssignmentExpression' && key === 'left'
            ? node.right
            : node.type === 'AssignmentPattern' && key === 'left'
              ? patternInit
              : undefined;
      if (Array.isArray(field)) {
        for (const item of field) {
          if (isAstNode(item)) {
            stack.push({
              node: item,
              nonRefId: isNonRefKey,
              patternInit: childPatternInit,
            });
          }
        }
      } else if (isAstNode(field)) {
        stack.push({
          node: field,
          nonRefId: isNonRefKey,
          patternInit: childPatternInit,
        });
      }
    }
  }
}
