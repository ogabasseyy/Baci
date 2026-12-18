import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const source = join(
  dirname(fileURLToPath(import.meta.url)),
  'rehearse-rootless.sh'
);

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'baci-rootless-rehearsal-'));
  const root = join(dir, 'rehearsal');
  const bin = join(dir, 'bin');
  mkdirSync(root, { mode: 0o700 });
  mkdirSync(bin);
  const script = join(dir, 'rehearse-rootless.sh');
  const original = readFileSync(source, 'utf8');
  assert.equal(
    original.includes('rehearsal_root=/var/lib/baci-builder-pilot/rehearsal'),
    true
  );
  writeFileSync(
    script,
    original.replace(
      'rehearsal_root=/var/lib/baci-builder-pilot/rehearsal',
      `rehearsal_root=${root}`
    )
  );
  const executable = (name, body) => {
    const path = join(bin, name);
    writeFileSync(path, `#!${process.execPath}\n${body}\n`);
    chmodSync(path, 0o755);
  };
  executable('id', "process.stdout.write(process.env.FAKE_USER + '\\n');");
  executable('stat', "process.stdout.write(process.env.FAKE_STAT + '\\n');");
  executable(
    'install',
    "const fs = require('node:fs'); const dest = process.argv.at(-1); fs.writeFileSync(dest, 'busybox fixture'); fs.chmodSync(dest, 0o555);"
  );
  executable(
    'rootlesskit',
    `const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const bundle = args.find((arg) => arg.startsWith('--bundle=')).slice(9);
const mode = (name) => fs.statSync(name).mode & 0o777;
const observation = {
  args,
  bundle,
  config: JSON.parse(fs.readFileSync(path.join(bundle, 'config.json'), 'utf8')),
  modes: [bundle, path.join(bundle, 'rootfs'), path.join(bundle, 'rootfs/bin'), path.join(bundle, 'rootfs/proc')].map(mode),
};
fs.writeFileSync(process.env.CAPTURE_FILE, JSON.stringify(observation));
if (observation.modes.some((value) => value !== 0o755) || process.env.FAIL_ROOTLESS === '1') process.exit(42);
process.stdout.write('baci-builder-pilot-offline-ok\\n');`
  );
  const capture = join(dir, 'capture.json');
  const run = (env = {}) =>
    spawnSync('bash', [script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        FAKE_USER: 'baci-builder-pilot',
        FAKE_STAT: 'baci-builder-pilot:baci-builder-pilot:700',
        CAPTURE_FILE: capture,
        ...env,
      },
    });
  return { dir, root, script, capture, run };
}

test('rejects the wrong account and an unprovisioned rehearsal root', () => {
  const f = fixture();
  try {
    assert.equal(f.run({ FAKE_USER: 'other' }).status, 1);
    rmSync(f.root, { recursive: true });
    assert.equal(f.run().status, 1);
    assert.equal(existsSync(f.capture), false);
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test('rejects wrong ownership or mode and a symlinked rehearsal root', () => {
  const f = fixture();
  try {
    assert.equal(f.run({ FAKE_STAT: 'root:root:700' }).status, 1);
    assert.equal(
      f.run({ FAKE_STAT: 'baci-builder-pilot:baci-builder-pilot:755' }).status,
      1
    );
    rmSync(f.root, { recursive: true });
    symlinkSync(f.dir, f.root);
    assert.equal(f.run().status, 1);
    assert.equal(existsSync(f.capture), false);
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test('constructs the offline rootless OCI command and cleans its private workdir', () => {
  const f = fixture();
  try {
    const result = f.run();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /baci-builder-pilot-offline-ok/);
    const observation = JSON.parse(readFileSync(f.capture, 'utf8'));
    assert.deepEqual(observation.modes, [0o755, 0o755, 0o755, 0o755]);
    assert.deepEqual(observation.args.slice(0, 3), [
      '--net=host',
      '/usr/local/bin/runsc',
      assertArgument('--root=', observation.args[2]),
    ]);
    assert.ok(observation.args.includes('--rootless=true'));
    assert.ok(observation.args.includes('--network=none'));
    assert.ok(observation.args.includes('--ignore-cgroups=true'));
    assert.ok(observation.args.includes(`--bundle=${observation.bundle}`));
    assert.deepEqual(observation.args.slice(-2), [
      `--bundle=${observation.bundle}`,
      'baci-pilot-offline-smoke',
    ]);
    assert.equal(observation.config.process.user.uid, 65534);
    assert.equal(observation.config.process.noNewPrivileges, true);
    assert.equal(observation.config.root.readonly, true);
    assert.ok(
      observation.config.linux.namespaces.some(
        (entry) => entry.type === 'network'
      )
    );
    assert.equal(existsSync(dirname(observation.bundle)), false);
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test('cleans the workdir if the rootless runner fails', () => {
  const f = fixture();
  try {
    const result = f.run({ FAIL_ROOTLESS: '1' });
    assert.equal(result.status, 42);
    const observation = JSON.parse(readFileSync(f.capture, 'utf8'));
    assert.equal(existsSync(dirname(observation.bundle)), false);
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
});

function assertArgument(prefix, value) {
  assert.ok(value.startsWith(prefix));
  return value;
}
