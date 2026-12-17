import { readFile } from 'node:fs/promises';
import { prepareRelease } from '../lib/brilstash/full/release';
import { resolveImages } from '../lib/brilstash/full/resolve-images';
import { stageFullCatalogue } from '../lib/brilstash/full/stage';

const installation = '9bdbc36a-4c31-4cc8-8b95-560755f3b08b';
async function query(sql: string, parameters: string[] = []) {
  const response = await fetch(
    'https://api.supabase.com/v1/projects/aivqthbxdshhltbwipbr/database/query',
    {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
      headers: {
        Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query: sql, parameters }),
    }
  );
  if (!response.ok) throw Error('Database operation failed');
  return (await response.json()) as Record<string, unknown>[];
}
async function main() {
  const [mode, ...extra] = process.argv.slice(2);
  if (
    extra.length ||
    !['--check', '--publish'].includes(mode ?? '') ||
    !process.env.SUPABASE_ACCESS_TOKEN
  )
    throw Error('Invalid configuration');
  const [{ digest, readiness_ref: ref }] = await query(
    'select digest,readiness_ref from private.brilstash_full_releases where installation_id=$1::uuid and revoked_at is null',
    [installation]
  );
  if (typeof digest !== 'string' || typeof ref !== 'string')
    throw Error('Missing baseline');
  const sql = await readFile(
    new URL('./brilstash-full-source.sql', import.meta.url),
    'utf8'
  );
  const rows = await query(sql.replaceAll(":'installation'", '$1'), [
    installation,
  ]);
  if (rows.length !== 1) throw Error('Missing source');
  const stage = stageFullCatalogue(
    await resolveImages(rows[0].jsonb_build_object)
  );
  if (stage.installationId !== installation)
    throw Error('Installation mismatch');
  const file = JSON.stringify(stage);
  const receipt = await prepareRelease(file, stage.digest, ref, 'automatic');
  console.log({
    products: receipt.products,
    pages: receipt.pages,
    belowFloor: stage.belowFloor,
  });
  if (mode === '--check') return;
  // Bind the artifact separately from SQL and keep it out of runner logs.
  const [{ oid }] = await query('select lo_create(0)::text as oid');
  if (typeof oid !== 'string') throw Error('Upload failed');
  try {
    const bytes = Buffer.from(file);
    for (let i = 0; i < bytes.length; i += 450000) {
      await query("select lo_put($1::oid,$2::bigint,decode($3,'base64'))", [
        oid,
        String(i),
        bytes.subarray(i, i + 450000).toString('base64'),
      ]);
    }
    const [{ status }] = await query(
      "select private.rotate_brilstash(convert_from(lo_get($1::oid),'UTF8'),$2::text,$3::text) as status",
      [oid, digest, receipt.hash]
    );
    if (
      status !== 'published' &&
      status !== 'unchanged' &&
      status !== 'deferred'
    )
      throw Error('Unexpected result');
    console.log(status);
  } finally {
    await query('select lo_unlink($1::oid)', [oid]);
  }
}
main().catch(() => {
  console.error(
    'BrilStash refresh failed. Inspect the active release before retrying.'
  );
  process.exitCode = 1;
});
