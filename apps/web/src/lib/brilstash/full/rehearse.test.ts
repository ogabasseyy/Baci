import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { fullFixture } from './fixture';
import { rehearseCatalogue } from './rehearse';

it('verifies over HTTP before writing private immutable candidates and can refresh without replacing them', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'brilstash-'));
  try {
    const input = fullFixture(101);
    const first = await rehearseCatalogue(input, dir);
    expect(first).toMatchObject({ products: 108, pages: 2 });
    const file = join(dir, `${first.digest}.json`);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    const saved = await readFile(file, 'utf8');
    const row = input.rows[0];
    if (!row) throw Error();
    row.price = 350000;
    const next = await rehearseCatalogue(input, dir, JSON.parse(saved));
    expect(next.digest).not.toBe(first.digest);
    expect(await readFile(file, 'utf8')).toBe(saved);
    await expect(
      rehearseCatalogue({ ...input, sourceTime: '2020-01-01T00:00:00Z' }, dir)
    ).rejects.toThrow();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
