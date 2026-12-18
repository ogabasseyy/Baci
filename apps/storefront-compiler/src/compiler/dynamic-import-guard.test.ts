import { describe, expect, it } from 'vitest';
import { StorefrontCompilerError } from './closed-graph-plugin';
import { assertNoUnresolvedDynamicImports } from './dynamic-import-guard';

describe('dynamic-import-guard', () => {
  it('allows strings, regexes, object/class methods named import(), member .import(), import.meta, and approved external dynamic specifiers while rejecting unresolved dynamic import() expressions', () => {
    expect(() =>
      assertNoUnresolvedDynamicImports(
        `
        const label = "import(secret)";
        const helper = {
          import(value) { return value; },
          async *importStream(v) { yield v; }
        };
        class Importer {
          static async import(value) { return value; }
        }
        function check(x, s, obj) {
          if (x) /import(secret)/.test(s);
          return obj.import(s) || helper.import(s) || Importer.import(s) || import.meta.url || import("react");
        }
        `,
        new Set(['react'])
      )
    ).not.toThrow();

    // Inner unresolved import(bad) inside a method default parameter or method body is still rejected
    expect(() =>
      assertNoUnresolvedDynamicImports(
        `const helper = { import(v = import(bad)) { return v; } };`,
        new Set(['react'])
      )
    ).toThrow(StorefrontCompilerError);

    expect(() =>
      assertNoUnresolvedDynamicImports(
        `class Loader { import(v) { return import(v); } }`,
        new Set(['react'])
      )
    ).toThrow(StorefrontCompilerError);

    expect(() =>
      assertNoUnresolvedDynamicImports(
        `const modPath = "./feature"; export const load = () => import(modPath);`,
        new Set(['react'])
      )
    ).toThrow(StorefrontCompilerError);

    expect(() =>
      assertNoUnresolvedDynamicImports(
        `export const tpl = (x) => \`\${import(\`./\${x}\`)}\`;`,
        new Set(['react'])
      )
    ).toThrow(StorefrontCompilerError);

    expect(() =>
      assertNoUnresolvedDynamicImports(
        'export const divExpr = (a, b, m) => (a + b) / import(m);',
        new Set(['react'])
      )
    ).toThrow(StorefrontCompilerError);

    expect(() =>
      assertNoUnresolvedDynamicImports(
        'export const unapproved = () => import("./escaped.js");',
        new Set(['react'])
      )
    ).toThrow(StorefrontCompilerError);

    expect(() =>
      assertNoUnresolvedDynamicImports(
        'export const spreadCall = (f, v) => f(...import(v));',
        new Set(['react'])
      )
    ).toThrow(StorefrontCompilerError);

    expect(() =>
      assertNoUnresolvedDynamicImports(
        'export const objDiv = (spec) => ({}) / import(spec) / 2;',
        new Set(['react'])
      )
    ).toThrow(/Unresolved non-literal dynamic import\(\)/);

    expect(() =>
      assertNoUnresolvedDynamicImports(
        'const x = {} / import(spec) / 2; export default x;',
        new Set(['react'])
      )
    ).toThrow(/Unresolved non-literal dynamic import\(\)/);

    expect(() =>
      assertNoUnresolvedDynamicImports(
        'const fnDiv = function() {} / import(spec) / 2; export default fnDiv;',
        new Set(['react'])
      )
    ).toThrow(/Unresolved non-literal dynamic import\(\)/);
  });
});
