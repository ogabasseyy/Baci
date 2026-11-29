import { parse } from 'acorn';
import { describe, expect, it } from 'vitest';
import type { AstRecord } from './cookie-source-ast-helpers';
import { collectModuleCookieBindings } from './cookie-source-bindings';

function parseModule(code: string): AstRecord {
  return parse(code, {
    ecmaVersion: 'latest',
    sourceType: 'module',
  }) as unknown as AstRecord;
}

describe('cookie-source-bindings', () => {
  it('propagates transitive const strings, browser global aliases, and reflective call aliases', () => {
    const ast = parseModule(
      `const part = 'coo';
       const full = part + 'kie';
       const win = window;
       const doc = win.document;
       const { get: readProp } = Reflect;`
    );
    const bindings = collectModuleCookieBindings(ast);
    expect(bindings.constStrings.get('full')).toBe('cookie');
    expect(bindings.browserGlobalRefs.has('win')).toBe(true);
    expect(bindings.browserGlobalRefs.has('doc')).toBe(true);
    expect(bindings.reflectiveCallIds.has('readProp')).toBe(true);
  });

  it('excludes reassigned or parameter-shadowed names from const strings and safe plain objects', () => {
    const ast = parseModule(
      `const safeObj = { cookie: 'ok' };
       const shadowed = { cookie: 'ok' };
       let mutableKey = 'cookie';
       mutableKey = 'other';
       function run(shadowed) { return shadowed; }`
    );
    const bindings = collectModuleCookieBindings(ast);
    expect(bindings.safeConstObjects.has('safeObj')).toBe(true);
    expect(bindings.safeConstObjects.has('shadowed')).toBe(false);
    expect(bindings.constStrings.has('mutableKey')).toBe(false);
  });
});
