import { type Node, parse } from 'acorn';
import { StorefrontCompilerError } from './closed-graph-plugin';

interface ImportExpressionNode extends Node {
  type: 'ImportExpression';
  source: Node & { value?: unknown };
  options?: unknown;
  phase?: unknown;
}

function isAstNode(value: unknown): value is Node {
  return (
    value !== null &&
    typeof value === 'object' &&
    'type' in value &&
    typeof value.type === 'string' &&
    'start' in value &&
    typeof value.start === 'number' &&
    'end' in value &&
    typeof value.end === 'number'
  );
}

function isImportExpressionNode(node: Node): node is ImportExpressionNode {
  return (
    node.type === 'ImportExpression' &&
    'source' in node &&
    isAstNode(node.source)
  );
}

export function assertNoUnresolvedDynamicImports(
  code: string,
  allowedDynamicSpecifiers: ReadonlySet<string>
): void {
  let ast: Node;
  try {
    ast = parse(code, { ecmaVersion: 'latest', sourceType: 'module' });
  } catch (error) {
    throw new StorefrontCompilerError(
      'GRAPH_ESCAPE_BLOCKED',
      error instanceof Error
        ? `Failed to parse prebundled module syntax: ${error.message}`
        : 'Failed to parse prebundled module syntax'
    );
  }

  const stack: Node[] = [ast];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    if (current.type === 'ImportExpression') {
      if (!isImportExpressionNode(current)) {
        throw new StorefrontCompilerError(
          'GRAPH_ESCAPE_BLOCKED',
          'Unexpected ImportExpression AST shape in storefront code'
        );
      }
      if (current.options != null || current.phase != null) {
        throw new StorefrontCompilerError(
          'GRAPH_ESCAPE_BLOCKED',
          'Dynamic import() with options, attributes, or phase modifiers is forbidden in storefront code'
        );
      }
      if (
        current.source.type !== 'Literal' ||
        typeof current.source.value !== 'string'
      ) {
        throw new StorefrontCompilerError(
          'GRAPH_ESCAPE_BLOCKED',
          'Unresolved non-literal dynamic import() expression is forbidden in storefront code'
        );
      }
      if (!allowedDynamicSpecifiers.has(current.source.value)) {
        throw new StorefrontCompilerError(
          'GRAPH_ESCAPE_BLOCKED',
          `Unresolved dynamic import specifier "${current.source.value}" escaped the closed virtual graph`
        );
      }
    }
    for (const [key, field] of Object.entries(current)) {
      if (key === 'type' || key === 'start' || key === 'end') continue;
      if (Array.isArray(field)) {
        for (const item of field) {
          if (isAstNode(item)) stack.push(item);
        }
      } else if (isAstNode(field)) {
        stack.push(field);
      }
    }
  }
}
