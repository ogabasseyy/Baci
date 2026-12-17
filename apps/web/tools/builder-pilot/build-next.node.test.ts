import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = new URL('./build-next.sh', import.meta.url);
const flag = { BUILDER_PRIVATE_PILOT: '1' };
const host = { NEXT_PUBLIC_ROOT_DOMAIN: 'builder-mcp.usebaci.com' };

function fixture(t: TestContext) {
  const bin = mkdtempSync(join(tmpdir(), 'baci-builder-build-test-'));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  const unrelatedCwd = join(bin, 'cwd');
  mkdirSync(unrelatedCwd);
  for (const command of ['node', 'pnpm']) {
    writeFileSync(
      join(bin, command),
      [
        '#!/bin/sh',
        `printf "%s" "${command}"`,
        'printf " <%s>" "$@"',
        'printf "\\n%s|%s|%s|%s|%s\\n" "$PWD" "$NODE_ENV" "$BACI_STOREFRONT_BUILD_READS" "$NEXT_TELEMETRY_DISABLED" "$COPILOTKIT_TELEMETRY_DISABLED"',
      ].join('\n'),
      { mode: 0o700 }
    );
  }
  return (env: Record<string, string>) =>
    spawnSync('/bin/sh', [fileURLToPath(script)], {
      encoding: 'utf8',
      cwd: unrelatedCwd,
      env: { PATH: `${bin}:/usr/bin:/bin`, ...env },
      timeout: 5000,
    });
}

test('rejects missing or incorrect pilot routing before invoking any build command', (t) => {
  const build = fixture(t);
  for (const env of [
    {},
    flag,
    host,
    { ...host, BUILDER_PRIVATE_PILOT: '0' },
    { ...flag, NEXT_PUBLIC_ROOT_DOMAIN: 'usebaci.com' },
  ]) {
    const result = build(env);
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /requires the dedicated pilot host and flag/);
  }
});

test('runs typegen, typed navigation, and the exact private route build with offline reads', (t) => {
  const result = fixture(t)({ ...flag, ...host, NODE_ENV: 'development' });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  const env = `${fileURLToPath(new URL('../..', script)).replace(/\/$/, '')}|production|offline|1|true`;
  const routes = [
    'src/app/(auth)/login/page.tsx',
    'src/app/auth/callback/route.ts',
    'src/app/builder/experience/preview/page.tsx',
    'src/app/api/csrf/route.ts',
    'src/app/api/builder-experience/preview/route.ts',
    'src/app/api/builder/mobile-draft/route.ts',
  ].join(',');
  assert.deepEqual(result.stdout.trimEnd().split('\n'), [
    'pnpm <exec> <next> <typegen>',
    env,
    'node <tools/prepare-typed-navigation.mjs> <--output> <.typed-navigation/link.d.ts>',
    env,
    `pnpm <exec> <next> <build> <--debug-build-paths> <${routes}>`,
    env,
  ]);
});
