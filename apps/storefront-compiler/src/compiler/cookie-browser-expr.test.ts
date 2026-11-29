import { parse } from 'acorn';
import { describe, expect, it } from 'vitest';
import {
  fnBodyReturnsBrowser,
  isBrowserGlobalExpr,
} from './cookie-browser-expr';
import type { AstRecord } from './cookie-source-ast-helpers';

function parseModule(code: string): AstRecord {
  return parse(code, {
    ecmaVersion: 'latest',
    sourceType: 'module',
  }) as unknown as AstRecord;
}

describe('cookie-browser-expr', () => {
  it('propagates browser provenance through DOM calls, ownerDocument accessors, and function returns', () => {
    const ast = parseModule(
      `document.getElementsByTagName('html')[0].ownerDocument;
       target.ownerDocument;
       function getDoc() { return window.document; }`
    );
    const body = ast.body as AstRecord[];
    expect(isBrowserGlobalExpr(body[0].expression, new Set())).toBe(true);
    expect(isBrowserGlobalExpr(body[1].expression, new Set())).toBe(true);
    expect(
      fnBodyReturnsBrowser(body[2], new Set(), new Set(), new Map(), new Set())
    ).toBe(true);
  });
});
