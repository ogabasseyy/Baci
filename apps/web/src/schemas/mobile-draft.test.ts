import { expect, it } from 'vitest';
import { mobileDesign, mobileDraftInput, mobilePages } from './mobile-draft';

const merchantId = '3c69f500-457c-4bb9-817b-b25ada159f36';
const base = { merchantId, version: 1 };
const design = {
  layout: 'editorial',
  image: 'waves',
  note: 'Hello',
  placement: 'top',
  accent: '#223344',
};
const save = { ...base, action: 'save', requestId: crypto.randomUUID() };
const valid = (input: unknown) => mobileDraftInput.safeParse(input).success;
it('keeps inspection and uploads independent of a draft version', () => {
  expect(valid({ merchantId, action: 'inspect' })).toBe(true);
  expect(valid({ ...base, action: 'inspect' })).toBe(false);
  for (const target of ['custom', 'template']) {
    const upload = { merchantId, action: 'upload', target, bytes: 'YWJj' };
    expect(valid(upload)).toBe(true);
    for (const bytes of ['', 'not base64', 'A'.repeat(2800004)])
      expect(valid({ ...upload, bytes })).toBe(false);
    expect(valid({ ...upload, target: 'public' })).toBe(false);
  }
});
it('requires positive integer revisions for editing actions', () => {
  for (const input of [
    { ...save, design },
    { ...base, action: 'preview' },
    { ...base, action: 'rewrite', title: 'Shop', prompt: 'Shorter' },
  ]) {
    expect(valid(input)).toBe(true);
    for (const version of [undefined, 0, -1, 1.5, '1'])
      expect(valid({ ...input, version })).toBe(false);
  }
  expect(
    valid({ ...base, action: 'rewrite', title: 'Shop', prompt: ' ' })
  ).toBe(false);
});
it('accepts an explicit reset or title edit but refuses an empty save or invalid request id', () => {
  expect(valid(save)).toBe(false);
  expect(valid({ ...save, design: null })).toBe(true);
  expect(valid({ ...save, title: 'New' })).toBe(true);
  expect(valid({ ...save, title: 'New', requestId: 'invalid' })).toBe(false);
  expect(valid({ ...save, title: '<tag>' })).toBe(false);
});
it('limits saved page keys and requests to the supported routes', () => {
  for (const page of [
    '/products/[handle]',
    '/collections/[handle]',
    '/pages/about',
    '/',
    '/checkout',
    '/pages/../home',
    `/pages/${'s'.repeat(56)}`,
  ]) {
    const allowed = [
      '/products/[handle]',
      '/collections/[handle]',
      '/pages/about',
    ].includes(page);
    expect(valid({ ...save, design, page })).toBe(allowed || page === '/');
    expect(
      mobilePages.safeParse({
        original: 'src/main.tsx',
        pages: { [page]: { design, title: 'Shop', existing: false } },
      }).success
    ).toBe(allowed);
  }
});
it('bounds design text, section counts, colour and asset identifiers', () => {
  const section = { title: 'Sale', body: 'Today' };
  expect(
    mobileDesign.safeParse({
      ...design,
      sections: Array(4).fill(section),
      note: 'a'.repeat(90),
      image: 'upload',
      assetId: 'a'.repeat(64),
    }).success
  ).toBe(true);
  for (const invalid of [
    { sections: Array(5).fill(section) },
    { note: 'a'.repeat(91) },
    { accent: 'red' },
    { assetId: 'bad' },
    { note: '{code}' },
    { image: 'upload' },
    { url: 'https://example.org' },
  ]) {
    expect(mobileDesign.safeParse({ ...design, ...invalid }).success).toBe(
      false
    );
  }
});
it('preserves dotted source paths but rejects traversal and non-entry extensions', () => {
  const validPath = (original: string) =>
    mobilePages.safeParse({ original, pages: {} }).success;
  for (const path of [
    'src/shop.client.tsx',
    'src.v2/shop.tsx',
    'ui.v2/index.jsx',
  ])
    expect(validPath(path)).toBe(true);
  for (const path of [
    '/shop.tsx',
    'src/../x.tsx',
    'src//shop.ts',
    'main.css',
    'app%20.tsx',
    './foo.tsx',
  ])
    expect(validPath(path)).toBe(false);
});
