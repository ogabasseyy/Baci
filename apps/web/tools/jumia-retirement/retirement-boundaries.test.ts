import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

const run = promisify(execFile);

it('executes the offline Jumia Node suites on the real worker modules', async () => {
  const files = [
    'batch-activation-hold.node.mjs',
    'order-catalog-boundary.node.mjs',
    'order-cursor-boundary.node.mjs',
  ].map((file) => fileURLToPath(new URL(file, import.meta.url)));
  const { stdout } = await run(process.execPath, ['--test', ...files], {
    timeout: 20_000,
  });
  expect(stdout).toMatch(/(?:ℹ|#) tests 29\b/);
  expect(stdout).toMatch(/(?:ℹ|#) fail 0\b/);
}, 25_000);
