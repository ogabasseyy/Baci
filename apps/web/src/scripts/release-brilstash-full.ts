import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { prepareRelease } from '../lib/brilstash/full/release';
import { verifyReleasedFeed } from '../lib/brilstash/full/verify-released-feed';

async function main() {
  const [mode, digest, reference, ...extra] = process.argv.slice(2);
  const dir = process.env.BRILSTASH_STAGE_DIR;
  if (
    !dir?.startsWith('/') ||
    !digest ||
    !/^[0-9a-f]{64}$/.test(digest) ||
    !reference ||
    extra.length ||
    (mode !== '--check' && mode !== '--apply' && mode !== '--verify-live')
  )
    throw Error();
  const bytes = await readFile(join(dir, `${digest}.json`));
  const file = new TextDecoder('utf-8', {
    fatal: true,
    ignoreBOM: true,
  }).decode(bytes);
  const { sql, ...receipt } = await prepareRelease(file, digest, reference);
  if (mode === '--verify-live') {
    const token = process.env.BRILSTASH_FEED_BEARER;
    if (!token) throw Error();
    await verifyReleasedFeed(JSON.parse(file), digest, token);
  }
  if (mode === '--apply') {
    if (!process.env.PGSERVICE) throw Error();
    const result = spawnSync('psql', ['-X', '-qAtw', '-v', 'ON_ERROR_STOP=1'], {
      input: sql,
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    if (result.status !== 0) throw Error();
  }
  process.stdout.write(JSON.stringify({ mode, digest, ...receipt }) + '\n');
}
main().catch(() => {
  process.stderr.write(
    'Release not confirmed. Check operator inputs and database state before retrying.\n'
  );
  process.exitCode = 1;
});
