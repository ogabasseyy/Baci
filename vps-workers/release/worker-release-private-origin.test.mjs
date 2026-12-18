import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { createHost, releaseScript } from './worker-release.test-fixtures.mjs';

function write(path, content, mode = 0o644) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  chmodSync(path, mode);
}

function createPortableHost(t) {
  const host = createHost();
  t.after(() => rmSync(host.base, { recursive: true, force: true }));
  if (process.platform !== 'linux') {
    write(
      join(host.base, 'stubs/flock'),
      '#!/usr/bin/env bash\nexit 0\n',
      0o755
    );
  }
  return host;
}

test('reconciles an existing repo.git origin URL before fetching', (t) => {
  const host = createPortableHost(t);

  const repoDir = join(host.root, 'repo.git');
  spawnSync('git', ['init', '--quiet', '--bare', repoDir], {
    encoding: 'utf8',
  });
  spawnSync(
    'git',
    [
      '-C',
      repoDir,
      'remote',
      'add',
      'origin',
      'https://invalid.example/old.git',
    ],
    { encoding: 'utf8' }
  );

  const build = host.run('build', host.firstSha);
  assert.equal(build.status, 0, build.stderr);

  const remoteUrl = spawnSync(
    'git',
    ['-C', repoDir, 'remote', 'get-url', 'origin'],
    { encoding: 'utf8' }
  );
  assert.equal(remoteUrl.status, 0);
  assert.equal(remoteUrl.stdout.trim(), join(host.base, 'origin.git'));
});

test('fails closed when an SSH deploy key exists without known_hosts', (t) => {
  const host = createPortableHost(t);

  const keyPath = join(host.root, '.ssh/id_ed25519');
  write(keyPath, 'PRIVATE KEY STUB\n', 0o600);

  const build = host.run('build', host.firstSha);
  assert.notEqual(build.status, 0);
  assert.match(build.stderr, /known_hosts is missing/);
});

test('switches default origin to SSH and pins GIT_SSH_COMMAND when deploy key is provisioned', (t) => {
  const host = createPortableHost(t);

  const keyPath = join(host.root, '.ssh/id_ed25519');
  const knownHostsPath = join(host.root, '.ssh/known_hosts');
  write(keyPath, 'PRIVATE KEY STUB\n', 0o600);
  write(
    knownHostsPath,
    'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA\n',
    0o644
  );

  const stubsDir = join(host.base, 'ssh-git-stub');
  const realGit = spawnSync('which', ['git'], {
    encoding: 'utf8',
  }).stdout.trim();
  const logFile = join(host.root, 'git-fetch.log');
  write(
    join(stubsDir, 'git'),
    `#!/usr/bin/env bash
if [[ " $* " == *" fetch "* ]]; then
  printf 'SSH=%s\\n' "\${GIT_SSH_COMMAND:-}" > "${logFile}"
  exit 1
fi
exec "${realGit}" "$@"
`,
    0o755
  );

  const result = spawnSync('bash', [releaseScript, 'build', host.firstSha], {
    encoding: 'utf8',
    env: {
      HOME: host.root,
      PATH: `${stubsDir}:${join(host.base, 'stubs')}:${process.env.PATH}`,
      BACI_WORKER_ROOT: host.root,
      BACI_WORKER_LOCK_WAIT_SECONDS: '5',
    },
  });

  assert.notEqual(result.status, 0);
  const repoDir = join(host.root, 'repo.git');
  const remoteUrl = spawnSync(
    realGit,
    ['-C', repoDir, 'remote', 'get-url', 'origin'],
    { encoding: 'utf8' }
  );
  assert.equal(remoteUrl.stdout.trim(), 'git@github.com:ogabasseyy/Baci.git');

  const fetchLog = host.read('git-fetch.log');
  assert.match(fetchLog, /IdentitiesOnly=yes/);
  assert.match(fetchLog, /BatchMode=yes/);
  assert.match(fetchLog, /StrictHostKeyChecking=yes/);
  assert.ok(fetchLog.includes(keyPath));
  assert.ok(fetchLog.includes(knownHostsPath));
});
