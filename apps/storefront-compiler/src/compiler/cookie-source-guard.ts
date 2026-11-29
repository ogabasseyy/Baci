import { parse } from 'acorn';
import { transformSync } from 'esbuild';
import { StorefrontCompilerError } from './closed-graph-plugin';
import {
  type AstRecord,
  evalStaticString,
  isAstNode,
  isPlainApplicationDataExpr,
  isReflectiveNamespace,
  REFLECTIVE_KEY_METHODS,
  resolvePropKeyName,
  resolveSafeObjectInitProperty,
} from './cookie-source-ast-helpers';
import {
  collectModuleCookieBindings,
  isBrowserGlobalExpr,
} from './cookie-source-bindings';

const FORBIDDEN_COOKIE_NAMES: ReadonlySet<string> = new Set([
  'cookie',
  'cookieStore',
]);
const FORBIDDEN_LEGACY_ACCESSORS: ReadonlySet<string> = new Set([
  '__lookupGetter__',
  '__lookupSetter__',
  '__defineGetter__',
  '__defineSetter__',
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

  const {
    safeConstObjects,
    constStrings,
    browserGlobalRefs,
    browserReturningFns,
    reflectiveRefs,
    reflectiveCallIds,
  } = collectModuleCookieBindings(ast);
  const isBrowserExpr = (expr: unknown): boolean =>
    isBrowserGlobalExpr(
      expr,
      browserGlobalRefs,
      reflectiveRefs,
      constStrings,
      browserReturningFns
    );
  function fail(detail: string): never {
    throw new StorefrontCompilerError(
      'GRAPH_ESCAPE_BLOCKED',
      `Prohibited cookie access (${detail}) in merchant module "${filePath}"`
    );
  }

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
      safeConstObjects
    );

    if (
      node.type === 'Identifier' &&
      !nonRefId &&
      node.name === 'cookieStore'
    ) {
      fail('cookieStore identifier');
    }
    if (node.type === 'MemberExpression') {
      const prop = resolvePropKeyName(
        node.property,
        Boolean(node.computed),
        constStrings
      );
      if (prop && FORBIDDEN_LEGACY_ACCESSORS.has(prop)) {
        fail(`.${prop} legacy accessor reflection`);
      }
      if (
        prop &&
        FORBIDDEN_COOKIE_NAMES.has(prop) &&
        !(
          prop === 'cookie' &&
          isPlainApplicationDataExpr(node.object, safeConstObjects)
        )
      ) {
        fail(`.${prop} member access`);
      }
      if (node.computed && prop === null && isBrowserExpr(node.object)) {
        fail('unresolved computed property access on browser global');
      }
    }
    if (node.type === 'ObjectPattern' && Array.isArray(node.properties)) {
      for (const prop of node.properties) {
        if (!isAstNode(prop)) continue;
        if (prop.type === 'Property') {
          const propName = resolvePropKeyName(
            prop.key,
            Boolean(prop.computed),
            constStrings
          );
          if (propName && FORBIDDEN_LEGACY_ACCESSORS.has(propName)) {
            fail(`{ ${propName} } legacy accessor destructuring`);
          }
          if (
            propName &&
            FORBIDDEN_COOKIE_NAMES.has(propName) &&
            !isSafePattern
          ) {
            fail(`{ ${propName} } destructuring`);
          }
          if (
            prop.computed &&
            propName === null &&
            (patternInit === undefined || isBrowserExpr(patternInit))
          ) {
            fail('unresolved computed destructuring on browser global');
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
                    safeConstObjects
                  )
                : undefined;
            stack.push({ node: prop.value, patternInit: nestedInit });
          }
        } else {
          if (prop.type === 'RestElement' && isBrowserExpr(patternInit)) {
            fail('rest destructuring from browser global');
          }
          stack.push({ node: prop });
        }
      }
      continue;
    }
    if (node.type === 'BinaryExpression' && node.operator === 'in') {
      const lhs = evalStaticString(node.left, constStrings);
      if (
        lhs &&
        FORBIDDEN_COOKIE_NAMES.has(lhs) &&
        !isPlainApplicationDataExpr(node.right, safeConstObjects)
      ) {
        fail(`"${lhs}" in operator`);
      }
      if (lhs === null && isBrowserExpr(node.right)) {
        fail('unresolved dynamic "in" check on browser global');
      }
    }
    if (node.type === 'CallExpression' && Array.isArray(node.arguments)) {
      if (
        isAstNode(node.callee) &&
        node.callee.type === 'Identifier' &&
        typeof node.callee.name === 'string' &&
        reflectiveCallIds.has(node.callee.name)
      ) {
        const keyVal = evalStaticString(node.arguments[1], constStrings);
        if (
          keyVal &&
          (FORBIDDEN_COOKIE_NAMES.has(keyVal) ||
            FORBIDDEN_LEGACY_ACCESSORS.has(keyVal))
        ) {
          fail(`${node.callee.name}("${keyVal}") reflective access`);
        }
        if (
          keyVal === null &&
          !isPlainApplicationDataExpr(node.arguments[0], safeConstObjects)
        ) {
          fail(`unresolved ${node.callee.name}() reflective key`);
        }
      } else if (
        isAstNode(node.callee) &&
        node.callee.type === 'MemberExpression' &&
        isReflectiveNamespace(node.callee.object, reflectiveRefs, constStrings)
      ) {
        const method = resolvePropKeyName(
          node.callee.property,
          Boolean(node.callee.computed),
          constStrings
        );
        if (method === null) {
          fail('unresolved computed reflective method');
        }
        if (REFLECTIVE_KEY_METHODS.has(method)) {
          const keyVal = evalStaticString(node.arguments[1], constStrings);
          if (
            keyVal &&
            (FORBIDDEN_COOKIE_NAMES.has(keyVal) ||
              FORBIDDEN_LEGACY_ACCESSORS.has(keyVal))
          ) {
            fail(`${method}("${keyVal}") reflective access`);
          }
          if (
            keyVal === null &&
            !isPlainApplicationDataExpr(node.arguments[0], safeConstObjects)
          ) {
            fail(`unresolved ${method}() reflective key`);
          }
        } else if (
          (method === 'getOwnPropertyDescriptors' || method === 'assign') &&
          node.arguments.some((a) => isBrowserExpr(a))
        ) {
          fail(`${method}() on browser global`);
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
