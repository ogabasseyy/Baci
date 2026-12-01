import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const names = readFileSync(new URL(
  '../../apps/web/tools/db/replay-registry/20261201101500_configure_gift_card_pilot_amount/pending-sources.txt',
  import.meta.url
), 'utf8')
  .trim()
  .split('\n')
  .map((line) => line.split(' ')[1].slice(0, -4));

test('the complete PlayStation pilot cutover is one migration group', () => {
  const result = spawnSync('bash', ['-c', `
    source .github/scripts/deferred-production-migrations.sh
    cursor="$1"
    printf '%s\\n' "$cursor"
    while next="$(atomic_migration_group_next_base "$cursor")"; do
      printf '%s\\n' "$next"
      cursor="$next"
    done
  `, 'test', names[0]], { cwd: root, encoding: 'utf8' });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n'), names);
});


function verifyHistory(directory, entries, requireFiles = '1') {
  return spawnSync('bash', ['-c', `
    source .github/scripts/deferred-production-migrations.sh
    verify_gift_card_pilot_migration_history "$1" "$2" "$3"
  `, 'test', entries.join('\n'), directory, requireFiles], { cwd: root, encoding: 'utf8' });
}

test('the cutover refuses an incomplete source group or partial remote history', () => {
  const directory = mkdtempSync(join(tmpdir(), 'baci-gift-card-pilot-'));
  try {
    const absent = verifyHistory(directory, []);
    assert.equal(absent.status, 1);
    assert.match(absent.stderr, /incomplete gift-card pilot migration group/);
    assert.equal(verifyHistory(directory, [], '0').status, 0);
    writeFileSync(join(directory, `${names[0]}.sql`), 'SELECT 1;');
    const missing = verifyHistory(directory, []);
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /incomplete gift-card pilot migration group/);
    for (const name of names.slice(1)) {
      writeFileSync(join(directory, `${name}.sql`), 'SELECT 1;');
    }
    const history = names.map((name) => name.replace('_', '\t'));
    for (const entries of [[], history]) {
      const valid = verifyHistory(directory, entries);
      assert.equal(valid.status, 0, valid.stderr);
    }
    const partial = verifyHistory(directory, history.slice(1));
    assert.equal(partial.status, 1);
    assert.match(partial.stderr, /incomplete gift-card pilot migration group/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
