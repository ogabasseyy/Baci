import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { asActor, experienceSqlFixture } from './fixture.ts';

test('only broker-stamped pilot grants can renew a live attempt within its hard deadline', async () => {
  const fixture = await experienceSqlFixture();
  const client = await fixture.pool.connect();
  try {
    for (const migration of [
      '20261024072905_experience_private_foundation.sql',
      '20261024073533_experience_job_and_draft_lifecycle.sql',
      '20261203205000_builder_pilot_qualification_lease.sql',
      '20261204090000_builder_pilot_qualification_connection_lifetime.sql',
      '20261204153000_builder_pilot_yield_busy_build.sql',
    ])
      await fixture.pool.query(
        readFileSync(
          new URL(
            `../../../../supabase/migrations/${migration}`,
            import.meta.url
          ),
          'utf8'
        )
      );
    const [owner, merchant, artifact, job, attempt, pilot, regular] =
      Array.from({ length: 7 }, () => randomUUID());
    await fixture.pool.query('INSERT INTO auth.users (id) VALUES ($1)', [
      owner,
    ]);
    await fixture.pool.query(
      'INSERT INTO public.merchants (id,user_id) VALUES ($1,$2)',
      [merchant, owner]
    );
    await fixture.pool.query(
      "INSERT INTO public.experience_artifacts (id,merchant_id,source_digest,manifest) VALUES ($1,$2,$3,'{}')",
      [artifact, merchant, 'a'.repeat(64)]
    );
    await fixture.pool.query(
      "INSERT INTO public.experience_jobs (id,merchant_id,artifact_id,source_digest,retry_key,attempt_nonce,status) VALUES ($1,$2,$3,$4,$5,$6,'queued')",
      [job, merchant, artifact, 'a'.repeat(64), randomUUID(), attempt]
    );
    await fixture.providerPool.query(
      `INSERT INTO builder_authorization.connections
        (id,actor_user_id,provider_grant_id,scopes,allowed_merchant_ids,expires_at,pilot_qualification)
       VALUES ($1::uuid,$3,$1::uuid::text,ARRAY['storefront.read','storefront.write'],ARRAY[$4::uuid],now()+interval '1 hour',true),
              ($2::uuid,$3,$2::uuid::text,ARRAY['storefront.read','storefront.write'],ARRAY[$4::uuid],now()+interval '1 hour',false)`,
      [pilot, regular, owner, merchant]
    );
    assert.deepEqual(
      (
        await fixture.pool.query(`
          SELECT has_column_privilege('authenticated','builder_authorization.connections','pilot_qualification','UPDATE') AS stamp,
            has_function_privilege('anon','public.experience_lease_pilot_build(uuid,uuid,bigint,uuid,uuid,boolean)','EXECUTE') AS anonymous,
            has_function_privilege('anon','public.experience_yield_pilot_build(uuid,uuid,bigint,uuid,uuid)','EXECUTE') AS anonymous_yield
        `)
      ).rows[0],
      { stamp: false, anonymous: false, anonymous_yield: false }
    );
    const lease = (connection: string, claim: boolean, nonce = attempt) =>
      asActor(client, owner, () =>
        client.query(
          'SELECT public.experience_lease_pilot_build($1,$2,1,$3,$4,$5) success',
          [merchant, connection, job, nonce, claim]
        )
      );
    await assert.rejects(lease(regular, true), /BUILD_FAILED/);
    await fixture.providerPool.query(
      "UPDATE builder_authorization.connections SET expires_at=clock_timestamp()+interval '5 minutes' WHERE id=$1",
      [pilot]
    );
    await assert.rejects(lease(pilot, true), /BUILD_FAILED/);
    assert.equal(
      (
        await fixture.pool.query(
          'SELECT status FROM public.experience_jobs WHERE id=$1',
          [job]
        )
      ).rows[0].status,
      'queued'
    );
    await fixture.providerPool.query(
      "UPDATE builder_authorization.connections SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1",
      [pilot]
    );
    assert.equal((await lease(pilot, true)).rows[0].success, true);
    assert.equal(
      (
        await fixture.pool.query(
          `SELECT j.pilot_qualification_deadline < c.expires_at AS grant_outlives_attempt
           FROM public.experience_jobs j
           JOIN builder_authorization.connections c ON c.id=$2
           WHERE j.id=$1`,
          [job, pilot]
        )
      ).rows[0].grant_outlives_attempt,
      true
    );
    await assert.rejects(lease(pilot, true), /BUILD_FAILED/);
    await assert.rejects(lease(pilot, false, randomUUID()), /BUILD_FAILED/);
    await fixture.pool.query(
      "UPDATE public.experience_jobs SET lease_expires_at=clock_timestamp()+interval '20 seconds', pilot_qualification_deadline=clock_timestamp()+interval '2 minutes' WHERE id=$1",
      [job]
    );
    assert.equal((await lease(pilot, false)).rows[0].success, true);
    assert.equal(
      (
        await fixture.pool.query(
          'SELECT lease_expires_at = pilot_qualification_deadline AS capped FROM public.experience_jobs WHERE id=$1',
          [job]
        )
      ).rows[0].capped,
      true
    );
    await fixture.pool.query(
      "UPDATE public.experience_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
      [job]
    );
    await assert.rejects(lease(pilot, false), /BUILD_FAILED/);
    const retry = randomUUID();
    await fixture.pool.query(
      "UPDATE public.experience_jobs SET status='queued',attempt_nonce=$2 WHERE id=$1",
      [job, retry]
    );
    await asActor(client, owner, () =>
      client.query('SELECT public.experience_claim_build($1,$2,1,$3,$4)', [
        merchant,
        pilot,
        job,
        retry,
      ])
    );
    await assert.rejects(lease(pilot, false, retry), /BUILD_FAILED/);
    const busyJob = randomUUID();
    const busyAttempt = randomUUID();
    await fixture.pool.query(
      "INSERT INTO public.experience_jobs (id,merchant_id,artifact_id,source_digest,retry_key,attempt_nonce,status) VALUES ($1,$2,$3,$4,$5,$6,'queued')",
      [busyJob, merchant, artifact, 'a'.repeat(64), randomUUID(), busyAttempt]
    );
    const busyLease = (nonce: string) =>
      asActor(client, owner, () =>
        client.query(
          'SELECT public.experience_lease_pilot_build($1,$2,1,$3,$4,true)',
          [merchant, pilot, busyJob, nonce]
        )
      );
    await busyLease(busyAttempt);
    assert.equal(
      (
        await asActor(client, owner, () =>
          client.query(
            'SELECT public.experience_yield_pilot_build($1,$2,1,$3,$4) AS yielded',
            [merchant, pilot, busyJob, busyAttempt]
          )
        )
      ).rows[0].yielded,
      true
    );
    const yielded = (
      await fixture.pool.query(
        'SELECT status,attempt_nonce,lease_expires_at,pilot_qualification_deadline,pilot_qualification_attempt FROM public.experience_jobs WHERE id=$1',
        [busyJob]
      )
    ).rows[0];
    assert.equal(yielded.status, 'queued');
    assert.notEqual(yielded.attempt_nonce, busyAttempt);
    assert.equal(yielded.lease_expires_at, null);
    assert.equal(yielded.pilot_qualification_deadline, null);
    assert.equal(yielded.pilot_qualification_attempt, null);
    await assert.rejects(busyLease(busyAttempt), /BUILD_FAILED/);
    await busyLease(yielded.attempt_nonce);
  } finally {
    client.release();
    await fixture.close();
  }
});
