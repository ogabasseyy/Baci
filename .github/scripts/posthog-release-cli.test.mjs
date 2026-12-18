import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const wrapper = new URL('./posthog-release-cli.sh', import.meta.url);
function run({ mode, args = ['hermes', 'upload'], customMsg }) {
  const root = mkdtempSync(join(tmpdir(), 'posthog-cli-test-'));
  try {
    const cli = join(root, 'cli');
    const calls = join(root, 'calls');
    writeFileSync(cli, `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$CALLS"
count=$(wc -l < "$CALLS")
if [[ -n "\${CUSTOM_MSG:-}" ]]; then echo "$CUSTOM_MSG"; exit 8; fi
if [[ "$MODE" == transient && "$count" -eq 3 ]]; then exit 0; fi
if [[ "$MODE" == auth ]]; then echo 'HTTP 401 unauthorized'; exit 7; fi
echo 'failed to get release from hash: Request error: error sending request for url (https://synthetic.example/api/projects/1/error_tracking/releases/hash/test)'
exit 8
`);
    writeFileSync(join(root, 'sleep'), '#!/usr/bin/env bash\nexit 0\n');
    chmodSync(cli, 0o755);
    chmodSync(join(root, 'sleep'), 0o755);
    const result = spawnSync('bash', [wrapper.pathname, ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${root}:${process.env.PATH}`,
        POSTHOG_RELEASE_CLI: cli,
        MODE: mode,
        CALLS: calls,
        ...(customMsg === undefined ? {} : { CUSTOM_MSG: customMsg }),
      },
    });
    return { ...result, calls: readFileSync(calls, 'utf8').trim().split('\n') };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
test('recovers transient PostHog Hermes upload network failures without rerunning bundling', () => {
  const result = run({ mode: 'transient' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.calls, Array(3).fill('hermes upload --skip-on-conflict'));
});
test('persistent upload transport failure still blocks release after bounded retries', () => {
  const result = run({ mode: 'network' });
  assert.equal(result.status, 8);
  assert.equal(result.calls.length, 3);
});
test('authentication failures fail immediately', () => {
  const result = run({ mode: 'auth' });
  assert.equal(result.status, 7);
  assert.equal(result.calls.length, 1);
  assert.match(result.stderr, /non-transport output; not retrying/);
});
test('hermes upload gains --skip-on-conflict exactly once', () => {
  const appended = run({ mode: 'auth' });
  assert.deepEqual(appended.calls, ['hermes upload --skip-on-conflict']);
  const explicit = run({ mode: 'auth', args: ['hermes', 'upload', '--skip-on-conflict'] });
  assert.deepEqual(explicit.calls, ['hermes upload --skip-on-conflict']);
});
test('Hermes clone failures are never swallowed or retried', () => {
  const result = run({ mode: 'network', args: ['hermes', 'clone'] });
  assert.equal(result.status, 8);
  assert.equal(result.calls.length, 1);
});

for (const message of [
  'request failed: EAI_AGAIN getaddrinfo registry.example.com',
  'connection failed: ECONNRESET by peer',
  'DNS lookup failed: ENOTFOUND registry.example.com',
  'upload failed: socket hang up',
]) {
  test(`retries DNS/TCP transient signature: ${message}`, () => {
    const result = run({ mode: 'network', customMsg: message });
    assert.equal(result.status, 8);
    assert.equal(result.calls.length, 3);
  });
}

function runAdminSetup(t, platform, name) {
  const root = mkdtempSync(join(tmpdir(), 'admin-posthog-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, 'node_modules/.bin');
  const cli = join(root, 'node_modules/@posthog/cli');
  mkdirSync(bin, { recursive: true });
  mkdirSync(cli, { recursive: true });
  writeFileSync(join(cli, 'run-posthog-cli.js'), 'console.log(JSON.stringify(process.argv.slice(2)))');
  writeFileSync(join(bin, 'hog'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const workflow = readFileSync(new URL(`../workflows/${platform}-release.yml`, import.meta.url), 'utf8');
  const body = workflow.split(`- name: ${name}\n        run: |\n`)[1]?.split('\n      - name:')[0];
  assert.ok(body);
  const path = join(root, 'path');
  writeFileSync(path, '');
  execFileSync('bash', ['-eo', 'pipefail', '-c', body.replace(/^          /gm, '')], {
    cwd: root,
    env: { ...process.env, GITHUB_PATH: path, GITHUB_WORKSPACE: root, HOME: root },
  });
  return { root, bin, path };
}

test('Admin Android exposes hog to native Gradle uploads', (t) => {
  const { bin, path } = runAdminSetup(t, 'android', 'Normalize PostHog CLI executable bit');
  assert.ok(readFileSync(path, 'utf8').split('\n').includes(bin));
});

test('Admin iOS preserves the Expo plugin conflict flag exactly once', (t) => {
  const { root } = runAdminSetup(t, 'ios', 'Expose PostHog CLI to Xcode');
  const args = ['dsym', 'upload', 'path with spaces', '--skip-on-conflict'];
  const out = execFileSync(join(root, '.posthog/posthog-cli'), args, { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out), args);
});
