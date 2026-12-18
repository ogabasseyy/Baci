import type { ExperienceManifest } from '@baci/shared/experience';
import { expect, it } from 'vitest';
import { editPage, readPages } from './mobile-pages';

const base = () =>
  ({
    entry: 'app.tsx',
    files: [
      {
        path: 'app.tsx',
        content: 'export default function App(){return <main>Keep</main>}',
      },
    ],
    routes: [{ path: '/', view: 'home' }],
  }) as ExperienceManifest;
it('isolates routes, preserves original source and refuses overlapping native pages', () => {
  const m = base();
  const a = editPage(m, '/pages/studio', 'Studio & sound', null);
  m.files.push(a);
  expect(readPages(m).pages['/pages/studio'].title).toBe('Studio & sound');
  expect(a.content).toContain('Studio &amp; sound');
  expect(m.files[0]).toEqual(base().files[0]);
  expect(() => editPage(m, '/checkout', 'No', null)).toThrow();
  expect(() => editPage(m, '/pages/privacy', 'No', null)).toThrow();
  a.content += 'custom';
  expect(() => readPages(m)).toThrow();
});
it('adds multiple independent route overrides and preserves existing commerce code', () => {
  const m = base();
  m.routes.push({ path: '/products/[handle]', view: 'product' });
  const file = editPage(m, '/products/[handle]', 'Headphones', null);
  m.files.push(file);
  const next = editPage(m, '/pages/studio', 'Studio', {
    layout: 'gallery',
    placement: 'top',
    accent: null,
    image: 'waves',
    note: 'October',
  });
  file.content = next.content;
  expect(readPages(m).pages['/products/[handle]'].existing).toBe(true);
  expect(file.content).toContain('width="100%"');
  expect(file.content).toContain('<Original {...props}/>');
  expect(m.routes).toHaveLength(3);
});
it('keeps line separators out of generated metadata comments', () => {
  const file = editPage(base(), '/pages/story', 'One\u2028Two', null);
  expect(file.content.split('\n')[0]).not.toContain('\u2028');
});
it('keeps native product ownership when no working custom product route exists', () => {
  const m = base();
  expect(() => editPage(m, '/products/[handle]', 'Headphones', null)).toThrow(
    'Native product page'
  );
  expect(m).toEqual(base());
});
it('requires product navigation to replace a native collection', () => {
  const m = base();
  expect(() => editPage(m, '/collections/[handle]', 'Shop', null)).toThrow(
    'Native collection'
  );
  expect(m).toEqual(base());
  m.capabilities = ['navigation'];
  m.packages = [];
  expect(editPage(m, '/collections/[handle]', 'Shop', null).content).toContain(
    'View product'
  );
});
it('inherits the storefront theme and keeps authored headings on design-only saves', () => {
  const m = base();
  m.routes.push({ path: '/pages/about-us', view: 'editorial' });
  const file = editPage(m, '/pages/about-us', undefined, null);
  m.files.push(file);
  expect(file.content).not.toContain('#182038');
  expect(file.content).not.toContain('<h1>');
  expect(readPages(m).pages['/pages/about-us'].title).toBe('about us');
  expect(editPage(m, '/pages/about-us', 'About', null).content).toContain(
    '<h1>About</h1>'
  );
});
it('composes new editorial pages while leaving original routes untouched', () => {
  const m = base();
  const file = editPage(m, '/pages/look-book', undefined, null);
  m.files.push(file);
  expect(file.content).toContain('data-baci-story');
  expect(file.content).toContain('Look book');
  expect(readPages(m).pages['/pages/look-book'].existing).toBe(false);
  expect(file.content).toContain('system-ui');
  expect(file.content).toContain('clamp(');
  expect(file.content).not.toContain('https://');
});
