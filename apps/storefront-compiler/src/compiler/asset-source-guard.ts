import { parse } from 'acorn';
import { transformSync } from 'esbuild';
import { StorefrontCompilerError } from './closed-graph-plugin';

type AstRecord = Record<string, unknown> & { type: string };

const ASSET_PATH_TOKEN_RE = /(?:^|[\s"',(])\/assets\/([^\s"',)]*)/g;
const DYNAMIC_ASSET_PREFIX_RE = /(?:^|[\s"',(])\/assets\/[^\s"',)]*$/;

function isAstNode(value: unknown): value is AstRecord {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as { type?: unknown }).type === 'string'
  );
}

function evalStaticString(
  node: unknown,
  constStrings: ReadonlyMap<string, string>,
  seenIds: ReadonlySet<string> = new Set()
): string | null {
  if (!isAstNode(node)) return null;
  if (node.type === 'Literal') {
    return typeof node.value === 'string' ? node.value : null;
  }
  if (node.type === 'Identifier' && typeof node.name === 'string') {
    if (seenIds.has(node.name)) return null;
    return constStrings.get(node.name) ?? null;
  }
  if (node.type === 'TemplateLiteral') {
    const quasis = Array.isArray(node.quasis) ? node.quasis : [];
    const exprs = Array.isArray(node.expressions) ? node.expressions : [];
    let out = '';
    for (let idx = 0; idx < quasis.length; idx++) {
      const q = quasis[idx];
      const cooked = isAstNode(q)
        ? (q.value as { cooked?: unknown } | undefined)?.cooked
        : undefined;
      if (typeof cooked !== 'string') return null;
      out += cooked;
      if (idx < exprs.length) {
        const inner = evalStaticString(exprs[idx], constStrings, seenIds);
        if (inner === null) return null;
        out += inner;
      }
    }
    return out;
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = evalStaticString(node.left, constStrings, seenIds);
    const right = evalStaticString(node.right, constStrings, seenIds);
    return left !== null && right !== null ? left + right : null;
  }
  return null;
}

function collectConstStrings(ast: AstRecord): Map<string, string> {
  const pending = new Map<string, unknown>();
  const duplicateNames = new Set<string>();
  const stack: AstRecord[] = [ast];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) continue;
    if (
      node.type === 'VariableDeclaration' &&
      Array.isArray(node.declarations)
    ) {
      for (const decl of node.declarations) {
        if (
          isAstNode(decl) &&
          isAstNode(decl.id) &&
          decl.id.type === 'Identifier' &&
          typeof decl.id.name === 'string'
        ) {
          const name = decl.id.name;
          if (node.kind !== 'const' || pending.has(name)) {
            duplicateNames.add(name);
            pending.delete(name);
          } else if (!duplicateNames.has(name)) {
            pending.set(name, decl.init);
          }
        }
      }
    }
    for (const [k, v] of Object.entries(node)) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      if (Array.isArray(v)) {
        for (const item of v) if (isAstNode(item)) stack.push(item);
      } else if (isAstNode(v)) {
        stack.push(v);
      }
    }
  }
  const constStrings = new Map<string, string>();
  for (let pass = 0; pass < 8 && pending.size > 0; pass++) {
    let progressed = false;
    for (const [name, init] of Array.from(pending.entries())) {
      const val = evalStaticString(init, constStrings, new Set([name]));
      if (val !== null) {
        constStrings.set(name, val);
        pending.delete(name);
        progressed = true;
      }
    }
    if (!progressed) break;
  }
  return constStrings;
}

function verifyStaticAssetString(
  text: string,
  filePath: string,
  declaredAssetIds: ReadonlySet<string>
): void {
  if (!text.includes('/assets/')) return;
  ASSET_PATH_TOKEN_RE.lastIndex = 0;
  let match = ASSET_PATH_TOKEN_RE.exec(text);
  while (match !== null) {
    const assetId = match[1] ?? '';
    if (!assetId || !declaredAssetIds.has(assetId)) {
      throw new StorefrontCompilerError(
        'GRAPH_ESCAPE_BLOCKED',
        `Undeclared asset URL "/assets/${assetId}" in merchant module "${filePath}"`
      );
    }
    match = ASSET_PATH_TOKEN_RE.exec(text);
  }
}

export function assertValidMerchantAssetLiterals(
  filePath: string,
  source: string,
  loader: 'tsx' | 'ts' | 'jsx' | 'js',
  declaredAssetIds: ReadonlySet<string>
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

  const constStrings = collectConstStrings(ast);
  const stack: AstRecord[] = [ast];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) continue;

    if (
      node.type === 'Literal' ||
      node.type === 'TemplateLiteral' ||
      (node.type === 'BinaryExpression' && node.operator === '+')
    ) {
      const staticVal = evalStaticString(node, constStrings);
      if (staticVal !== null) {
        verifyStaticAssetString(staticVal, filePath, declaredAssetIds);
        continue;
      }
      if (node.type === 'TemplateLiteral' && Array.isArray(node.quasis)) {
        for (const q of node.quasis) {
          const cooked = isAstNode(q)
            ? (q.value as { cooked?: unknown } | undefined)?.cooked
            : undefined;
          if (
            typeof cooked === 'string' &&
            DYNAMIC_ASSET_PREFIX_RE.test(cooked)
          ) {
            throw new StorefrontCompilerError(
              'GRAPH_ESCAPE_BLOCKED',
              `Dynamic "/assets/*" path construction is forbidden in merchant module "${filePath}"`
            );
          }
        }
      } else if (node.type === 'BinaryExpression') {
        const lhs = evalStaticString(node.left, constStrings);
        if (lhs !== null && DYNAMIC_ASSET_PREFIX_RE.test(lhs)) {
          throw new StorefrontCompilerError(
            'GRAPH_ESCAPE_BLOCKED',
            `Dynamic "/assets/*" path construction is forbidden in merchant module "${filePath}"`
          );
        }
      }
    }

    for (const [k, v] of Object.entries(node)) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      if (Array.isArray(v)) {
        for (const item of v) if (isAstNode(item)) stack.push(item);
      } else if (isAstNode(v)) {
        stack.push(v);
      }
    }
  }
}
