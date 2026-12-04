// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it.each([
  { args: [] },
  { args: ['/nonexistent/synthetic-pilot.json'] },
])('fails closed with a generic startup error for invalid daemon inputs (%#)', ({
  args,
}) => {
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      'apps/web/tools/builder-pilot/runtime/verifier-main.ts',
      ...args,
    ],
    {
      cwd: fileURLToPath(new URL('../../../../../', import.meta.url)),
      env: {
        NODE_ENV: 'test',
        PATH: process.env.PATH,
        TSX_TSCONFIG_PATH: './apps/web/tsconfig.builder-pilot.json',
      },
      encoding: 'utf8',
      timeout: 15000,
    }
  );
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(1);
  expect(result.stderr.trim()).toBe('PILOT_VERIFIER_STARTUP_FAILED');
  expect(result.stdout).toBe('');
}, 20000);
