import { parse } from 'acorn';
import { describe, expect, it } from 'vitest';
import {
  type AstRecord,
  evalStaticString,
  isPlainApplicationDataExpr,
  isReflectiveNamespace,
  resolvePropKeyName,
} from './cookie-source-ast-helpers';
import { isBrowserGlobalExpr } from './cookie-source-bindings';

function parseModule(code: string): AstRecord {
  return parse(code, {
    ecmaVersion: 'latest',
    sourceType: 'module',
  }) as unknown as AstRecord;
}

describe('cookie-source-ast-helpers', () => {
  it('evaluates static string literals, template expressions, const bindings, and concatenations', () => {
    const consts = new Map([['prefix', 'coo']]);
    const ast = parseModule(
      `const a = prefix + 'kie'; const b = \`\${prefix}kie\`;`
    );
    const body = ast.body as AstRecord[];
    const initA = (body[0].declarations as AstRecord[])[0].init;
    const initB = (body[1].declarations as AstRecord[])[0].init;
    expect(evalStaticString(initA, consts)).toBe('cookie');
    expect(evalStaticString(initB, consts)).toBe('cookie');
  });

  it('recognizes pure application data objects and browser global expressions', () => {
    const ast = parseModule(`const obj = { cookie: 'ok' }; window.document;`);
    const body = ast.body as AstRecord[];
    const objInit = (body[0].declarations as AstRecord[])[0].init as AstRecord;
    const safe = new Map([['safeObj', objInit]]);
    expect(
      isPlainApplicationDataExpr(
        { type: 'Identifier', name: 'safeObj', start: 0, end: 7 },
        safe
      )
    ).toBe(true);
    const winDoc = body[1].expression;
    expect(isBrowserGlobalExpr(winDoc, new Set())).toBe(true);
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
