import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { refreshSettings } from '../config/brilstash-refresh';
import { prepareRelease } from '../lib/brilstash/full/release';
import { resolveImages } from '../lib/brilstash/full/resolve-images';
import { stageFullCatalogue } from '../lib/brilstash/full/stage';

const { installation } = refreshSettings;
async function query(sql: string, parameters: string[] = []) {
  const response = await fetch(refreshSettings.databaseUrl, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(refreshSettings.databaseTimeout),
    headers: {
      Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query: sql, parameters }),
  });
  if (!response.ok) throw Error('Database operation failed');
  const rows: unknown = await response.json();
  if (
    !Array.isArray(rows) ||
    !rows.every(
      (row): row is Record<string, unknown> =>
        row !== null && typeof row === 'object' && !Array.isArray(row)
    )
  )
    throw Error('Database operation failed');
  return rows;
}
export async function refreshBrilStash(args: string[]) {
  const [mode, ...extra] = args;
  if (
    extra.length ||
    !['--check', '--publish'].includes(mode ?? '') ||
    !process.env.SUPABASE_ACCESS_TOKEN
  )
    throw Error('Invalid configuration');
  const baseline = await query(
    mode === '--publish'
      ? 'select r.digest,r.readiness_ref from private.brilstash_rotation b left join private.brilstash_full_releases r on r.installation_id=b.installation_id and r.digest=b.current_digest and r.revoked_at is null where b.installation_id=$1::uuid'
      : 'select digest,readiness_ref from private.brilstash_full_releases where installation_id=$1::uuid and revoked_at is null',
    [installation]
  );
  if (mode === '--publish' && !baseline.length) {
    console.log('disabled');
    return;
  }
  const [{ digest, readiness_ref: ref }] = baseline;
  if (typeof digest !== 'string' || typeof ref !== 'string')
    throw Error('Missing baseline');
  const sql = await readFile(
    new URL('./brilstash-full-source.sql', import.meta.url),
    'utf8'
  );
  // Compare the complete source projection, including the ordered media
  // candidates. Only the export timestamp is expected to differ.
  const source = (parameter: string) => `select jsonb_build_object,
    encode(sha256(convert_to((jsonb_build_object-'sourceTime')::text,'UTF8')),'hex') as fingerprint
    from (${sql.trim().replace(/;$/, '').replaceAll(":'installation'", parameter)}) exported`;
  const rows = await query(source('$1'), [installation]);
  const fingerprint = rows[0]?.fingerprint;
  if (typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint))
    throw Error('Missing source fingerprint');
  if (rows.length !== 1) throw Error('Missing source');
  const stage = stageFullCatalogue(
    await resolveImages(rows[0].jsonb_build_object)
  );
  if (stage.installationId !== installation)
    throw Error('Installation mismatch');
  const file = JSON.stringify(stage);
  const receipt = await prepareRelease(file, stage.digest, ref, 'automatic');
  if (mode === '--check') {
    // Keep the management API requests bounded. The final projection
    // fingerprint covers drift across batches.
    for (let i = 0; i < stage.products.length; i += refreshSettings.batchSize) {
      const batch = stage.products.slice(i, i + refreshSettings.batchSize);
      const ids = Object.fromEntries(
        batch.map(({ external_id: id }) => [id, stage.identities[id]])
      );
      const [check] = await query(
        'select private.brilstash_candidate_inventory_ok(id,$3::jsonb,$4::jsonb) as valid from private.brilstash_full_releases where installation_id=$1::uuid and digest=$2 and revoked_at is null',
        [installation, digest, JSON.stringify(batch), JSON.stringify(ids)]
      );
      if (check?.valid !== true) throw Error('Invalid candidate inventory');
    }
    const [result] = await query(
      `select private.brilstash_withdrawals_ok(r.id,$3::jsonb)
      and exists(select from (${source('$1')}) live where fingerprint=$6)
      and r.pilot_digest=$4 and r.source_time<$5::timestamptz
      and $5::timestamptz>clock_timestamp()-interval '30 minutes'
      and (select count(*) from jsonb_object_keys(r.identities) k where not ($3::jsonb ? k))*10<=jsonb_array_length(r.products)
      and not exists(select from jsonb_each_text($3::jsonb) x join private.brilstash_identity_history h
        on h.installation_id=r.installation_id and h.external_id=x.key where h.identity_hash<>x.value)
      as safe from private.brilstash_full_releases r
      join private.brilstash_installations i on i.id=r.installation_id
        and i.admission='open' and i.retired_at is null and i.active_generation_id=r.pilot_generation_id
        and i.intended_credential_id=r.credential_id and i.credential_revision=r.credential_revision
        and i.serving_revision=r.serving_revision and i.catalogue_revision=r.catalogue_revision
      join private.brilstash_credentials c on c.installation_id=i.id and c.id=r.credential_id
        and c.revoked_at is null and (c.expires_at is null or c.expires_at>statement_timestamp())
      where r.installation_id=$1::uuid and r.digest=$2 and r.revoked_at is null`,
      [
        installation,
        digest,
        JSON.stringify(stage.identities),
        stage.pilotDigest,
        stage.sourceTime,
        fingerprint,
      ]
    );
    if (result?.safe !== true) throw Error('Unsafe transition');
  }
  console.log({
    candidateDigest: stage.digest,
    products: receipt.products,
    pages: receipt.pages,
    belowFloor: stage.belowFloor,
  });
  if (mode === '--check') return;
  // Bind the artifact separately from SQL and keep it out of runner logs.
  const upload = randomUUID();
  try {
    const bytes = Buffer.from(file);
    for (let i = 0; i < bytes.length; i += refreshSettings.uploadSize) {
      await query(
        "insert into private.brilstash_uploads(upload_id,offset_bytes,chunk) values ($1::uuid,$2::int,decode($3,'base64'))",
        [
          upload,
          String(i),
          bytes.subarray(i, i + refreshSettings.uploadSize).toString('base64'),
        ]
      );
    }
    if (process.env.GITHUB_ACTIONS === 'true') {
      const response = await fetch(refreshSettings.mainUrl, {
        headers: {
          Authorization: `Bearer ${process.env.GH_TOKEN}`,
          Accept: 'application/vnd.github+json',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(refreshSettings.revisionTimeout),
      });
      if (
        !response.ok ||
        !process.env.GITHUB_SHA ||
        (await response.json()).sha !== process.env.GITHUB_SHA
      )
        throw Error('Superseded workflow');
    }
    const [{ status }] = await query(
      `select private.rotate_brilstash(convert_from((select string_agg(chunk,''::bytea order by offset_bytes) from private.brilstash_uploads where upload_id=$1::uuid),'UTF8'),$2::text,$3::text,$5::text) as status from (${source('$4')}) live where fingerprint=$5`,
      [upload, digest, receipt.hash, installation, fingerprint]
    );
    if (
      status !== 'published' &&
      status !== 'unchanged' &&
      status !== 'deferred'
    )
      throw Error('Unexpected result');
    console.log(status);
    console.log({
      activeDigest: status === 'published' ? stage.digest : digest,
    });
  } finally {
    await query(
      'delete from private.brilstash_uploads where upload_id=$1::uuid',
      [upload]
    );
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  refreshBrilStash(process.argv.slice(2)).catch(() => {
    console.error(
      'BrilStash refresh failed. Inspect the active release before retrying.'
    );
    process.exitCode = 1;
  });
