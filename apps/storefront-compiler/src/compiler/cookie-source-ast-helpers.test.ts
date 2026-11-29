import { parse } from 'acorn';
import { describe, expect, it } from 'vitest';
import {
  type AstRecord,
  collectSafeConstPlainObjects,
  evalStaticString,
  isPlainApplicationDataExpr,
  isReflectiveNamespace,
  resolvePropKeyName,
} from './cookie-source-ast-helpers';

function parseModule(code: string): AstRecord {
  return parse(code, {
    ecmaVersion: 'latest',
    sourceType: 'module',
  }) as unknown as AstRecord;
}

describe('cookie-source-ast-helpers', () => {
  it('evaluates static string literals, template literals, and concatenations', () => {
    const ast = parseModule(`const a = 'coo' + 'kie'; const b = \`cookie\`;`);
    const body = ast.body as AstRecord[];
    const initA = (body[0].declarations as AstRecord[])[0].init;
    const initB = (body[1].declarations as AstRecord[])[0].init;
    expect(evalStaticString(initA)).toBe('cookie');
    expect(evalStaticString(initB)).toBe('cookie');
  });

  it('tracks unshadowed const object literals and rejects shadowed bindings', () => {
    const ast = parseModule(
      `const safeObj = { cookie: 'ok' };
       const shadowed = { cookie: 'ok' };
       function run(shadowed) { return shadowed; }`
    );
    const safe = collectSafeConstPlainObjects(ast);
    expect(safe.has('safeObj')).toBe(true);
    expect(safe.has('shadowed')).toBe(false);
    expect(
      isPlainApplicationDataExpr(
        { type: 'Identifier', name: 'safeObj', start: 0, end: 7 },
        safe
      )
    ).toBe(true);
  });

  it('identifies reflective namespaces and computed property names', () => {
    const ast = parseModule(`window['Reflect'].get(document, 'cookie');`);
    const call = (ast.body as AstRecord[])[0].expression as AstRecord;
    const callee = call.callee as AstRecord;
    expect(isReflectiveNamespace(callee.object)).toBe(true);
    expect(resolvePropKeyName(callee.property, Boolean(callee.computed))).toBe(
      'get'
    );
  });
});
