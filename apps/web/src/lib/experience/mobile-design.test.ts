import { expect, it } from 'vitest';
import { mobileDraftInput } from '@/schemas/mobile-draft';
import { applyDesign, readDesign, updateDesignCss } from './mobile-design';

const code =
  'export default function Shop(){return <main><header>Menu</header><section><article><h1>Title</h1><button onClick={()=>go()}>Go</button></article><aside>Item</aside></section><footer>End</footer></main>}';
const design = {
  layout: 'gallery',
  accent: '#084936',
  image: 'waves',
  note: 'A & B',
  placement: 'top',
} as const;
it('preserves custom code, escapes plain text and round trips design changes', () => {
  const edited = applyDesign(code, design);
  expect(edited).toContain('onClick={()=>go()}');
  expect(edited).toContain('A &amp; B');
  expect(edited.indexOf('<svg')).toBeLessThan(edited.indexOf('<section>'));
  expect(readDesign(edited)).toEqual(design);
  expect(applyDesign(edited, design)).toBe(edited);
  expect(applyDesign(edited, null)).toBe(code);
});
it('fails closed on ambiguous pages and rejects markup or CSS injections', () => {
  expect(() => applyDesign('const page=<><main/><main/></>', design)).toThrow();
  for (const bad of [
    { note: '{alert()}' },
    { accent: '#fff;display:none' },
    { image: 'javascript:foo' },
  ])
    expect(
      mobileDraftInput.safeParse({
        action: 'preview',
        merchantId: crypto.randomUUID(),
        version: 1,
        design: { ...design, ...bad },
      }).success
    ).toBe(false);
});
it('edits sections independently of the headline and restores original styles', () => {
  const d = {
    ...design,
    sections: [{ title: 'Sound', body: 'Bass & treble' }],
  };
  expect(
    mobileDraftInput.safeParse({
      action: 'save',
      version: 1,
      merchantId: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      design: d,
    }).success
  ).toBe(true);
  const edited = applyDesign(code, d);
  expect(edited).toContain('<h2>Sound</h2><p>Bass &amp; treble</p>');
  expect(applyDesign(edited, null)).toBe(code);
  expect(updateDesignCss(updateDesignCss('original', null, d), d, null)).toBe(
    'original'
  );
});
it('resolves uploaded images through the private runtime and removes the helper on reset', () => {
  const assetId = 'a'.repeat(64);
  const updated = applyDesign(code, { ...design, image: 'upload', assetId });
  expect(updated).toContain('useAssetUrl');
  expect(updated).not.toContain('/assets/');
  expect(applyDesign(updated, null)).toBe(code);
  expect(applyDesign(updated, design)).toBe(applyDesign(code, design));
});

import { pruneMobileBanner } from './mobile-design';

it('drops only a displaced mobile banner, retaining shared and unrelated assets', () => {
  const id = 'a'.repeat(64);
  const assets = [
    { assetId: id, alt: 'Store banner' },
    { assetId: 'b'.repeat(64), alt: 'Merchant' },
  ];
  expect(pruneMobileBanner(assets, id, [{ content: id }])).toEqual(assets);
  expect(pruneMobileBanner(assets, id, [{ content: 'changed' }])).toEqual(
    assets.slice(1)
  );
  expect(pruneMobileBanner(assets, assets[1].assetId, [])).toEqual(assets);
});
