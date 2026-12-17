import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { toBrilStashFeedItem } from '../schemas/brilstash-feed';
import { fullFixture } from '../lib/brilstash/full/fixture';
import { stageFullCatalogue } from '../lib/brilstash/full/stage';

const dir = mkdtempSync(join(tmpdir(), 'bril-release-cli-'));
const stage = stageFullCatalogue(fullFixture(1));
const marker = join(dir, 'called');
const stub = join(dir, 'mock-fetch.mjs');
writeFileSync(
  stub,
  `globalThis.fetch = async req => {
 if (req.headers.get('authorization') !== 'Bearer ' + 's'.repeat(43) || req.redirect !== 'error') throw Error();
 return Response.json(${JSON.stringify(stage.products.map(toBrilStashFeedItem))}, {headers:{
 'X-Catalogue-Digest': '${stage.digest}', 'X-Total-Pages': '1', 'X-Total-Count':'8'}});
};`
);
writeFileSync(join(dir, stage.digest + '.json'), JSON.stringify(stage));
// No database, inherited credentials or partner requests in this suite.
writeFileSync(
  join(dir, 'psql'),
  `#!/bin/sh
/bin/cat > "$BRILSTASH_STAGE_DIR/called"
echo private-error >&2
exit "$FAKE_EXIT"
`,
  { mode: 0o700 }
);
afterAll(() => rmSync(dir, { recursive: true, force: true }));
function run(
  mode: string,
  env: Record<string, string> = {},
  extra: string[] = []
) {
  return spawnSync(
    process.execPath,
    [
      '--import',
      stub,
      '--import',
      'tsx',
      'src/scripts/release-brilstash-full.ts',
      mode,
      stage.digest,
      'ready',
      ...extra,
    ],
    {
      encoding: 'utf8',
      timeout: 12000,
      env: { PATH: dir, BRILSTASH_STAGE_DIR: dir, ...env },
    }
  );
}
it('checks without invoking psql, and fails closed on invalid modes, extra args and missing credentials', () => {
  const checked = run('--check', { PGSERVICE: 'fixture' });
  expect(checked.status).toBe(0);
  expect(JSON.parse(checked.stdout)).toMatchObject({
    products: 8,
    digest: stage.digest,
    mode: '--check',
  });
  expect(checked.stdout).not.toContain('COPY');
  for (const result of [
    run('--bad'),
    run('--apply', { PGSERVICE: 'fixture' }, ['extra']),
    run('--apply'),
    run('--verify-live'),
  ]) {
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
  }
  const verified = run('--verify-live', {
    BRILSTASH_FEED_BEARER: 's'.repeat(43),
  });
  expect(verified.status).toBe(0);
  expect(JSON.parse(verified.stdout)).toMatchObject({
    mode: '--verify-live',
    products: 8,
  });
  expect(existsSync(marker)).toBe(false);
}, 65000);
it('only reports successful application after psql consumes the verified SQL and exits cleanly', () => {
  const failed = run('--apply', { PGSERVICE: 'fixture', FAKE_EXIT: '7' });
  expect(failed.status).toBe(1);
  expect(failed.stdout).toBe('');
  expect(failed.stderr).not.toContain('private-error');
  expect(readFileSync(marker, 'utf8')).toContain(
    'private.release_brilstash_full'
  );
  const ok = run('--apply', { PGSERVICE: 'fixture', FAKE_EXIT: '0' });
  expect(ok.status).toBe(0);
  expect(JSON.parse(ok.stdout)).toMatchObject({ mode: '--apply', products: 8 });
}, 30000);
