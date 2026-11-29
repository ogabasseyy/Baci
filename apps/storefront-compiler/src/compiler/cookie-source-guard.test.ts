import { describe, expect, it } from 'vitest';
import { StorefrontCompilerError } from './closed-graph-plugin';
import { assertNoMerchantCookieAccess } from './cookie-source-guard';

describe('cookie-source-guard', () => {
  it('allows ordinary TSX components, Map.get("cookie"), and plain literal application data', () => {
    expect(() =>
      assertNoMerchantCookieAccess(
        'src/App.tsx',
        `export default function App() {
          const catalog = { cookie: 'oatmeal-raisin' };
          const { product: { cookie } } = { product: { cookie: 'ginger-snap' } };
          const lookup = new Map([['cookie', 'choc-chip']]);
          return <section data-flavor={catalog.cookie} data-nested={cookie}>{lookup.get('cookie')}</section>;
        }`,
        'tsx'
      )
    ).not.toThrow();
  });

  it.each([
    [
      'direct document.cookie read',
      `export default function App() { return <p>{document.cookie}</p>; }`,
    ],
    [
      'nested destructuring from document wrapper',
      `export default () => { const { d: { cookie } } = { d: document }; return cookie; };`,
    ],
    [
      '__proto__ document escape',
      `export default () => ({ __proto__: document }).cookie;`,
    ],
    [
      'aliased const d = document; d.cookie',
      `export default () => { const d = document; return d.cookie; };`,
    ],
    [
      'optional-chained globalThis.document?.cookie',
      `export default () => globalThis.document?.cookie ?? '';`,
    ],
    [
      'computed string literal document["cookie"]',
      `export default () => document['cookie'];`,
    ],
    [
      'constant-concatenated document["coo" + "kie"]',
      `export default () => document['coo' + 'kie'];`,
    ],
    [
      'template-literal document[`cookie`]',
      'export default () => document[`cookie`];',
    ],
    [
      'object destructuring const { cookie } = document',
      `export default () => { const { cookie } = document; return cookie; };`,
    ],
    ['global cookieStore API', `export default () => cookieStore.getAll();`],
    [
      'window.cookieStore member access',
      `export default () => window.cookieStore;`,
    ],
    [
      'Reflect.get(document, "cookie")',
      `export default () => Reflect.get(document, 'cookie');`,
    ],
    [
      'Object.getOwnPropertyDescriptor(Document.prototype, "cookie")',
      `export default () => Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');`,
    ],
    [
      'parameter shadowing const plain object name',
      `const catalog = { cookie: 'ok' }; export default (catalog: Document) => catalog.cookie;`,
    ],
  ])('rejects %s with GRAPH_ESCAPE_BLOCKED', (_label, badSource) => {
    expect(() =>
      assertNoMerchantCookieAccess('src/Bad.tsx', badSource, 'tsx')
    ).toThrow(StorefrontCompilerError);
  });
});
