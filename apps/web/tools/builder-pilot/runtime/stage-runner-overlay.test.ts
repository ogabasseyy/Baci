import { execFileSync } from 'node:child_process';
import { existsSync, readlinkSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('stages compiler package links that resolve completely within the overlay', () => {
  const overlay = execFileSync(
    process.execPath,
    ['tools/builder-pilot/runtime/stage-runner-overlay.mjs'],
    { encoding: 'utf8' }
  ).trim();
  try {
    const root = join(overlay, 'node24/rootfs/opt/experience');
    const requireFromBridge = createRequire(
      join(root, 'tools/experience-runner/storefront-compiler-bridge.mjs')
    );
    const css = join(root, 'workspace/packages/tailwindcss');
    expect(requireFromBridge.resolve('tailwindcss/package.json')).toBe(
      realpathSync(join(css, 'package.json'))
    );
    expect(existsSync(join(css, 'index.css'))).toBe(true);
    for (const name of ['experience-sdk', 'shared']) {
      const link = join(root, 'node_modules/@baci', name);
      expect(readlinkSync(link)).toBe(`../../workspace/packages/${name}`);
      expect(existsSync(join(link, 'package.json'))).toBe(true);
    }
  } finally {
    rmSync(overlay, { recursive: true, force: true });
  }
}, 15000);
