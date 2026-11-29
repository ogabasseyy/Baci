import { parse } from 'acorn';
import { transformSync } from 'esbuild';
import { StorefrontCompilerError } from './closed-graph-plugin';
import {
  type AstRecord,
  evalStaticString,
  isAstNode,
} from './cookie-source-ast-helpers';
import { collectModuleCookieBindings } from './cookie-source-bindings';

const ASSET_PATH_TOKEN_RE = /(?:^|[\s"',(])\/assets\/([^\s"',)]*)/g;
const DYNAMIC_ASSET_PREFIX_RE = /(?:^|[\s"',(])\/assets\/[^\s"',)]*$/;
const CREDENTIALED_API_PATH_RE = /(?:^|[\s"',(])\/api(?:\/|\?|$)/;

function verifyStaticAssetString(
  text: string,
  filePath: string,
  declaredAssetIds: ReadonlySet<string>
): void {
  if (CREDENTIALED_API_PATH_RE.test(text)) {
    throw new StorefrontCompilerError(
      'GRAPH_ESCAPE_BLOCKED',
      `Same-origin credentialed "/api/*" endpoint access is forbidden in merchant module "${filePath}"`
    );
  }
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

  const { constStrings } = collectModuleCookieBindings(ast);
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
          if (typeof cooked === 'string') {
            if (CREDENTIALED_API_PATH_RE.test(cooked)) {
              throw new StorefrontCompilerError(
                'GRAPH_ESCAPE_BLOCKED',
                `Same-origin credentialed "/api/*" endpoint access is forbidden in merchant module "${filePath}"`
              );
            }
            if (DYNAMIC_ASSET_PREFIX_RE.test(cooked)) {
              throw new StorefrontCompilerError(
                'GRAPH_ESCAPE_BLOCKED',
                `Dynamic "/assets/*" path construction is forbidden in merchant module "${filePath}"`
              );
            }
          }
        }
      } else if (node.type === 'BinaryExpression') {
        const lhs = evalStaticString(node.left, constStrings);
        if (lhs !== null) {
          if (CREDENTIALED_API_PATH_RE.test(lhs)) {
            throw new StorefrontCompilerError(
              'GRAPH_ESCAPE_BLOCKED',
              `Same-origin credentialed "/api/*" endpoint access is forbidden in merchant module "${filePath}"`
            );
          }
          if (DYNAMIC_ASSET_PREFIX_RE.test(lhs)) {
            throw new StorefrontCompilerError(
              'GRAPH_ESCAPE_BLOCKED',
              `Dynamic "/assets/*" path construction is forbidden in merchant module "${filePath}"`
            );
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
}
