import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('retries a failed PostgreSQL key download before installing the key', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/ci.yml', import.meta.url),
    'utf8'
  );
  const toolchain =
    workflow
      .split('name: Install Supabase replay toolchain')[1]
      ?.split('      - name:')[0] ?? '';
  assert.match(toolchain, /bash \.github\/scripts\/install-supabase-replay-toolchain\.sh/);
  const script = readFileSync(
    new URL('../.github/scripts/install-supabase-replay-toolchain.sh', import.meta.url),
    'utf8'
  );
  assert.match(script, /bash \.github\/scripts\/install-postgresql-hosted\.sh/);
  const pgInstaller = readFileSync(
    new URL('../.github/scripts/install-postgresql-hosted.sh', import.meta.url),
    'utf8'
  );
  const download = pgInstaller.split('if ! apt_get')[0];
  assert.match(download, /--retry 3 --retry-all-errors/);
  assert.match(download, /--output "\$work\/pgdg\.asc"/);
  assert.match(download, /sudo install -m 0644 "\$work\/pgdg\.asc" "\$PGDG_KEYRING"/);
});
