import { describe, expect, it } from 'vitest';
import { createOgabasseyStorefrontManifest } from '../benchmark/ogabassey-catalog-fixture';
import { resolveEntryCssImportOrder } from './css-import-order';

describe('css-import-order', () => {
  it('collects eager virtual CSS imports in depth-first evaluation order before dynamic imports while ignoring commented/string imports', async () => {
    const manifest = createOgabasseyStorefrontManifest();
    manifest.files = [
      { path: 'src/a.css', content: '.btn { color: red; }' },
      { path: 'src/b.css', content: '.btn { color: green; }' },
      { path: 'src/lazy.css', content: '.btn { color: purple; }' },
      { path: 'src/z.css', content: '.btn { color: blue; }' },
      {
        path: 'src/LazyPanel.tsx',
        content:
          'import "./lazy.css";\nexport default function LazyPanel() { return <div />; }',
      },
      {
        path: 'src/Child.tsx',
        content:
          'import "./b.css";\nexport const loadLazy = () => import("./LazyPanel");\nexport function Child() { return <span />; }',
      },
      {
        path: 'src/StorefrontApp.tsx',
        content: [
          '// import "./a.css";',
          'const ignored = "import \'./a.css\'";',
          'import "./z.css";',
          'import { Child, loadLazy } from "./Child";',
          'import "./a.css";',
          'export default function App() { void ignored; void loadLazy; return <Child />; }',
        ].join('\n'),
      },
    ];

    await expect(resolveEntryCssImportOrder(manifest)).resolves.toEqual([
      'src/z.css',
      'src/b.css',
      'src/a.css',
      'src/lazy.css',
    ]);
  });
});
