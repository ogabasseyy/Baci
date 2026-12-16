import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { assertGuidePrebuilt } from './assert-guide-prebuilt.mjs';

const rootFiles = [
  'ad-platforms/meta-settings.jpg',
  'chatgpt-ads/nested/diagram.svg',
  'chatgpt-ads/nested/animated.gif',
  'chatgpt-ads/unusual-format.avif',
];

const mirroredFiles = [
  'partners/v1/openapi.json',
  'partners/v1/commerce-stack.svg',
  'social/ogabassey-home-v1.jpg',
  'social/santa-savings-2026-v1.jpg',
  'campaigns/santa-savings-illustration.webp',
  'campaigns/superquiz.png',
  'social/superquiz-v1.jpg',
];

function createFixture(files = rootFiles) {
  const root = mkdtempSync(join(tmpdir(), 'guide-prebuilt-'));
  for (const file of files) {
    for (const prefix of [
      'apps/web/public/guides',
      'public/guides',
      '.vercel/output/static/guides',
    ]) {
      const path = join(root, prefix, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `bytes for ${file}`);
    }
  }
  for (const file of mirroredFiles) {
    for (const prefix of ['apps/web/public', 'public', '.vercel/output/static']) {
      const path = join(root, prefix, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `bytes for ${file}`);
    }
  }
  return root;
}

test('checks parity and prebuilt bytes for every regular guide file', () => {
  const root = createFixture();
  try {
    assert.doesNotThrow(() => assertGuidePrebuilt(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails when an app guide file has no repository-root counterpart', () => {
  const root = createFixture();
  try {
    const appOnly = join(root, 'apps/web/public/guides/new-guide/diagram.svg');
    mkdirSync(dirname(appOnly), { recursive: true });
    writeFileSync(appOnly, 'app-only guide');
    assert.throws(() => assertGuidePrebuilt(root), /directories differ.*missing from public\/guides: new-guide\/diagram\.svg/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails when a repository-root guide file has no app counterpart', () => {
  const root = createFixture();
  try {
    const rootOnly = join(root, 'public/guides/new-guide/diagram.svg');
    mkdirSync(dirname(rootOnly), { recursive: true });
    writeFileSync(rootOnly, 'root-only guide');
    assert.throws(() => assertGuidePrebuilt(root), /directories differ.*missing from apps\/web\/public\/guides: new-guide\/diagram\.svg/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails when matching app and root files differ', () => {
  const root = createFixture();
  try {
    writeFileSync(join(root, 'apps/web/public/guides/chatgpt-ads/nested/diagram.svg'), 'changed app copy');
    assert.throws(() => assertGuidePrebuilt(root), /Guide asset copies differ: chatgpt-ads\/nested\/diagram\.svg/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails closed when a guide file is a symlink', () => {
  const root = createFixture();
  try {
    const guideDirectory = join(root, 'apps/web/public/guides');
    const file = join(guideDirectory, 'chatgpt-ads/nested/diagram.svg');
    const target = join(guideDirectory, 'chatgpt-ads/nested/diagram-target.svg');
    writeFileSync(target, 'symlink target');
    rmSync(file);
    symlinkSync(target, file);

    assert.throws(() => assertGuidePrebuilt(root), /symlinks: chatgpt-ads\/nested\/diagram\.svg/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails closed when a guide directory is a symlink', () => {
  const root = createFixture();
  try {
    const guideDirectory = join(root, 'apps/web/public/guides');
    const actualDirectory = join(guideDirectory, 'linked-target');
    mkdirSync(actualDirectory);
    writeFileSync(join(actualDirectory, 'diagram.svg'), 'symlink target');
    symlinkSync(actualDirectory, join(guideDirectory, 'linked-directory'));

    assert.throws(() => assertGuidePrebuilt(root), /symlinks: linked-directory/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails closed when the prebuilt guide file path contains a symlink', () => {
  const root = createFixture();
  try {
    const outputDirectory = join(root, '.vercel/output/static/guides');
    const file = join(outputDirectory, 'chatgpt-ads/nested/diagram.svg');
    const target = join(outputDirectory, 'chatgpt-ads/nested/diagram-target.svg');
    writeFileSync(target, 'symlink target');
    rmSync(file);
    symlinkSync(target, file);

    assert.throws(() => assertGuidePrebuilt(root), /symlinks: chatgpt-ads\/nested\/diagram\.svg/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails when any prebuilt guide file is missing or has different bytes', () => {
  const root = createFixture();
  try {
    const missing = join(root, '.vercel/output/static/guides/chatgpt-ads/unusual-format.avif');
    rmSync(missing);
    assert.throws(() => assertGuidePrebuilt(root), /Prebuilt guide file is missing: chatgpt-ads\/unusual-format\.avif/);

    writeFileSync(missing, 'restored');
    assert.throws(() => assertGuidePrebuilt(root), /Prebuilt guide file differs: chatgpt-ads\/unusual-format\.avif/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails closed when a required guide directory is absent or empty', () => {
  const missingApp = createFixture();
  try {
    rmSync(join(missingApp, 'apps/web/public/guides'), { recursive: true });
    assert.throws(() => assertGuidePrebuilt(missingApp), /Required guide directory is missing: apps\/web\/public\/guides/);
  } finally {
    rmSync(missingApp, { recursive: true, force: true });
  }

  const empty = mkdtempSync(join(tmpdir(), 'guide-prebuilt-empty-'));
  try {
    for (const directory of ['apps/web/public/guides', 'public/guides']) {
      mkdirSync(join(empty, directory), { recursive: true });
    }
    assert.throws(() => assertGuidePrebuilt(empty), /No guide files found/);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

for (const file of mirroredFiles) {
  test(`the production public folder ships the web app's ${file}`, () => {
    const asset = `public/${file}`;
    const app = readFileSync(new URL(`../../apps/web/${asset}`, import.meta.url));
    const production = readFileSync(new URL(`../../${asset}`, import.meta.url));
    assert.ok(app.length > 0);
    assert.ok(production.equals(app));
    if (file === 'partners/v1/openapi.json') {
      assert.equal(JSON.parse(production.toString()).openapi, '3.1.0');
    } else if (file.endsWith('.png')) {
      assert.equal(production.subarray(1, 4).toString(), 'PNG');
    } else if (file.endsWith('.webp')) {
      assert.equal(production.subarray(8, 12).toString(), 'WEBP');
    } else if (file.endsWith('.jpg')) {
      assert.deepEqual(production.subarray(0, 3), Buffer.from([0xff, 0xd8, 0xff]));
    } else {
      assert.match(production.toString(), /^<svg\s/);
    }
  });

  test(`rejects missing or mismatched mirrored assets for ${file}`, (t) => {
    const root = createFixture();
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const prefix of ['public', '.vercel/output/static']) {
      const path = join(root, prefix, file);
      rmSync(path);
      assert.throws(() => assertGuidePrebuilt(root), (error) => error.message.includes(file));
      writeFileSync(path, '<html>Store Not Found</html>');
      assert.throws(() => assertGuidePrebuilt(root), (error) => error.message.includes(file));
      writeFileSync(path, `bytes for ${file}`);
    }
    assert.doesNotThrow(() => assertGuidePrebuilt(root));
  });
}
