import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { fullFixture } from '../lib/brilstash/full/fixture';
import { stageFullCatalogue } from '../lib/brilstash/full/stage';

const dir = mkdtempSync(join(tmpdir(), 'bril-stage-cli-'));
function stage(args: string[], input: Buffer | string) {
  return spawnSync(
    process.execPath,
    ['--import', 'tsx', 'src/scripts/stage-brilstash-full.ts', ...args],
    {
      input,
      encoding: 'utf8',
      timeout: 12000,
      env: { PATH: process.env.PATH },
    }
  );
}
afterAll(() => rmSync(dir, { recursive: true, force: true }));
it('stages once, loads the exact reviewed baseline and rejects substituted files', () => {
  const input = fullFixture(1);
  const first = stageFullCatalogue(input);
  const initial = stage([dir, '--initial'], JSON.stringify(input));
  expect(initial.status).toBe(0);
  expect(JSON.parse(initial.stdout)).toMatchObject({
    digest: first.digest,
    products: 8,
  });
  const next = { ...input, sourceTime: new Date().toISOString() };
  const refresh = stage([dir, first.digest], JSON.stringify(next));
  expect(refresh.status).toBe(0);
  expect(JSON.parse(refresh.stdout).digest).toBe(
    stageFullCatalogue(next, first).digest
  );
  writeFileSync(
    join(dir, first.digest + '.json'),
    JSON.stringify({ ...first, digest: 'a'.repeat(64) })
  );
  const bad = stage([dir, first.digest], JSON.stringify(next));
  expect(bad.status).toBe(1);
  expect(bad.stderr).toContain('baseline read');
  expect(bad.stdout).toBe('');
}, 40000);
it('rejects extra arguments, traversal and malformed source bytes', () => {
  const input = fullFixture(1);
  const bytes = Buffer.from(JSON.stringify(input));
  bytes[bytes.indexOf('Sample Phone')] = 255;
  for (const [args, source] of [
    [[dir, '--initial', 'extra'], '{}'],
    [[dir, '../file'], '{}'],
    [[dir, '--initial'], bytes],
  ] as const) {
    const result = stage([...args], source);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('No promotion attempted');
  }
}, 40000);
