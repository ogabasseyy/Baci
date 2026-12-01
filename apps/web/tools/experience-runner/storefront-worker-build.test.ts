import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { afterEach, describe, expect, it } from 'vitest';

const appRoot = process.cwd();
const generatedBridge = path.join(
  appRoot,
  'tools/experience-runner/storefront-compiler-bridge.generated.mjs'
);
const fixtureDirs: string[] = [];
let generatedOwned = false;

afterEach(() => {
  for (const dir of fixtureDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
  if (generatedOwned) {
    rmSync(generatedBridge, { force: true });
    generatedOwned = false;
  }
});

describe('storefront-worker-build subprocess', () => {
  it('reads an ExperienceWorkerCompileInput from stdin and emits a zero-binding Worker release', async () => {
    const fixtureRoot = mkdtempSync(
      path.join(tmpdir(), 'baci-storefront-worker-build-')
    );
    fixtureDirs.push(fixtureRoot);
    generatedOwned = true;

    await build({
      entryPoints: ['tools/experience-runner/storefront-compiler-bridge.ts'],
      outfile: generatedBridge,
      absWorkingDir: appRoot,
      bundle: true,
      platform: 'node',
      format: 'esm',
      external: ['esbuild'],
      logLevel: 'silent',
    });

    const linkedBridge = path.join(
      fixtureRoot,
      'tools/experience-runner/storefront-compiler-bridge.mjs'
    );
    mkdirSync(path.dirname(linkedBridge), { recursive: true });
    symlinkSync(generatedBridge, linkedBridge);

    const workerPath = path.join(fixtureRoot, 'storefront-worker-build.mjs');
    copyFileSync(
      path.join(appRoot, 'tools/experience-runner/storefront-worker-build.mjs'),
      workerPath
    );
    copyFileSync(
      path.join(appRoot, 'tests/experience-performance/bounded-input.mjs'),
      path.join(fixtureRoot, 'bounded-input.mjs')
    );

    const stdout = execFileSync(process.execPath, [workerPath], {
      cwd: fixtureRoot,
      input: JSON.stringify({
        merchantSlug: 'orbit-gadgets',
        mode: 'full-code',
        hostOrigin: 'https://orbit-gadgets.mybaci.store',
        manifest: {
          format: 'baci.experience/v2',
          runtime: 'react-browser-sandbox/v1',
          sdkVersion: 'commerce-bridge/v1',
          entry: 'app.tsx',
          files: [
            { path: 'styles.css', content: '@import "tailwindcss";' },
            {
              path: 'app.tsx',
              content: `
                import './styles.css';
                import { defineSection, defineStorefront } from '@baci/experience-sdk';
                const Hero = defineSection({
                  type: 'hero',
                  render: () => <main className="p-4"><h1>Orbit Worker Subprocess</h1></main>,
                });
                export default defineStorefront({
                  sections: [Hero],
                  routes: [{ path: '/', view: 'home', sections: [{ type: 'hero', props: {} }] }],
                });
              `,
            },
          ],
          packages: [
            { name: '@baci/experience-sdk', versionRef: 'platform-pinned' },
          ],
          routes: [{ path: '/', view: 'home' }],
          assets: [],
          capabilities: ['catalog.read'],
        },
      }),
      encoding: 'utf8',
    });

    const release = JSON.parse(stdout) as {
      bindings: unknown[];
      buildDigest: string;
      cssCode: string;
      workerCode: string;
    };
    expect(release.bindings).toEqual([]);
    expect(release.buildDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(release.cssCode).toContain('.p-4');
    expect(release.workerCode).toContain('Orbit Worker Subprocess');

    const malformed = spawnSync(process.execPath, [workerPath], {
      cwd: fixtureRoot,
      input: '{not-valid-json',
      encoding: 'utf8',
    });
    expect(malformed.status).not.toBe(0);
    expect(malformed.stdout).toBe('');

    const badSlug = spawnSync(process.execPath, [workerPath], {
      cwd: fixtureRoot,
      input: JSON.stringify({ merchantSlug: 42, manifest: {} }),
      encoding: 'utf8',
    });
    expect(badSlug.status).not.toBe(0);
    expect(badSlug.stdout).toBe('');
  });
});
