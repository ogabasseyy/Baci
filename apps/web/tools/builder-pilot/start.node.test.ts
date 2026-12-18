import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  copyFileSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const executable = new URL('./start.mjs', import.meta.url);
const nodeModules = fileURLToPath(
  new URL('../../../../node_modules', executable)
);
const ready = 'Private builder pilot listening';

async function runFixture(
  t: TestContext,
  service: string,
  signal?: NodeJS.Signals
) {
  const directory = mkdtempSync(join(tmpdir(), 'baci-builder-start-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const entrypoint = join(directory, 'start.mjs');
  copyFileSync(executable, entrypoint);
  symlinkSync(nodeModules, join(directory, 'node_modules'), 'dir');
  writeFileSync(join(directory, 'service.ts'), service);
  const child = spawn(process.execPath, [entrypoint], {
    env: {},
    killSignal: 'SIGKILL',
    timeout: 5000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  let sent = false;
  child.stdout.setEncoding('utf8').on('data', (text) => {
    stdout += text;
    if (signal && !sent && stdout.includes(ready)) {
      sent = true;
      child.kill(signal);
    }
  });
  child.stderr.setEncoding('utf8').on('data', (text) => {
    stderr += text;
  });
  const [code, exitSignal] = await once(child, 'close');
  return {
    code,
    signal: exitSignal,
    stderr: stderr.trim(),
    stdout: stdout.trim(),
  };
}

test('only selects the server marker condition and closes on SIGTERM', async (t) => {
  const outcome = await runFixture(
    t,
    `
    import 'server-only';
    import { useState } from 'react';
    export async function startPilot() {
      if (typeof useState !== 'function') throw Error('Unexpected RSC React');
      const keepAlive = setInterval(() => {}, 1000);
      return async () => {
        clearInterval(keepAlive);
        console.log('fixture closed');
      };
    }
  `,
    'SIGTERM'
  );
  assert.deepEqual(outcome, {
    code: 0,
    signal: null,
    stderr: '',
    stdout: `${ready}\nfixture closed`,
  });
});

test('start failure returns exit code 1 with a generic log', async (t) => {
  const outcome = await runFixture(
    t,
    `
    export async function startPilot() {
      throw Error('synthetic private configuration value');
    }
  `
  );
  assert.deepEqual(outcome, {
    code: 1,
    signal: null,
    stderr: 'Private builder pilot startup failed',
    stdout: '',
  });
});

test('shutdown failure returns exit code 1 without logging private error details', async (t) => {
  const outcome = await runFixture(
    t,
    `
    export async function startPilot() {
      const keepAlive = setInterval(() => {}, 1000);
      return async () => {
        clearInterval(keepAlive);
        throw Error('synthetic private shutdown detail');
      };
    }
  `,
    'SIGINT'
  );
  assert.deepEqual(outcome, {
    code: 1,
    signal: null,
    stderr: '',
    stdout: ready,
  });
});
