import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  symlink,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const requireFromApp = createRequire(join(app, 'package.json'));
const node24 = 'node24/rootfs/opt/experience';
const browser = 'browser/rootfs/opt/experience';
const overlay = await mkdtemp(join(tmpdir(), 'baci-pilot-runner-overlay-'));

try {
  for (const [source, destination, external] of [
    [
      'tools/experience-runner/bundle-source.ts',
      `${node24}/tools/experience-runner/bundle-source-prerender.mjs`,
      ['esbuild'],
    ],
    [
      'tools/experience-runner/storefront-compiler-bridge.ts',
      `${node24}/tools/experience-runner/storefront-compiler-bridge.mjs`,
      ['esbuild'],
    ],
    [
      'tools/experience-runner/performance-worker.ts',
      `${browser}/performance-worker.mjs`,
      ['playwright-core'],
    ],
    [
      'tests/experience-browser/interaction-worker.ts',
      `${browser}/capture-worker.mjs`,
      ['playwright-core', 'react', 'react-dom/server'],
    ],
    [
      'tests/experience-browser/browser-checks.ts',
      `${browser}/browser-checks.mjs`,
      ['playwright-core', 'react', 'react-dom/server'],
    ],
    [
      'tests/experience-performance/prerender-browser-worker.ts',
      `${browser}/prerender-browser-worker.mjs`,
      ['playwright-core'],
    ],
  ]) {
    const output = await build({
      absWorkingDir: app,
      entryPoints: [source],
      outfile: join(overlay, destination),
      bundle: true,
      platform: 'node',
      format: 'esm',
      external,
    });
    if (output.warnings.length) throw Error('RUNNER_OVERLAY_BUNDLE_WARNINGS');
  }

  await build({
    absWorkingDir: app,
    entryPoints: ['tests/experience-browser/checkpoint-b-host.tsx'],
    outfile: join(overlay, browser, 'checkpoint-b-host.js'),
    bundle: true,
    platform: 'browser',
    format: 'esm',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    minify: true,
  });

  for (const [source, destination] of [
    [
      'tools/experience-runner/prerender-build-worker.mjs',
      'prerender-build-worker.mjs',
    ],
    [
      'tools/experience-runner/storefront-worker-build.mjs',
      'storefront-worker-build.mjs',
    ],
    [
      'tests/experience-performance/prerender-worker.mjs',
      'prerender-worker.mjs',
    ],
    ['tests/experience-performance/bounded-input.mjs', 'bounded-input.mjs'],
  ])
    await copyFile(join(app, source), join(overlay, node24, destination));

  const modules = join(overlay, node24, 'node_modules');
  const scopedModules = join(modules, '@baci');
  await mkdir(scopedModules, { recursive: true });
  for (const [name, relative] of [
    ['experience-sdk', 'src'],
    ['shared', 'src/experience'],
  ]) {
    const packageDir = resolve(app, '../../packages', name);
    const target = join(overlay, node24, 'workspace/packages', name);
    await mkdir(join(target, relative), { recursive: true });
    await copyFile(
      join(packageDir, 'package.json'),
      join(target, 'package.json')
    );
    for (const file of await readdir(join(packageDir, relative))) {
      if (/\.tsx?$/.test(file) && !file.includes('.test.'))
        await copyFile(
          join(packageDir, relative, file),
          join(target, relative, file)
        );
    }
    await symlink(
      `../../workspace/packages/${name}`,
      join(scopedModules, name)
    );
  }

  const cssRoot = dirname(requireFromApp.resolve('tailwindcss/package.json'));
  const tailwindTarget = join(
    overlay,
    node24,
    'workspace/packages/tailwindcss'
  );
  await mkdir(tailwindTarget, { recursive: true });
  for (const file of [
    'package.json',
    'index.css',
    'theme.css',
    'preflight.css',
    'utilities.css',
  ])
    await copyFile(join(cssRoot, file), join(tailwindTarget, file));
  await symlink(
    '../workspace/packages/tailwindcss',
    join(modules, 'tailwindcss')
  );
  console.log(overlay);
} catch (error) {
  await rm(overlay, { recursive: true, force: true });
  throw error;
}
