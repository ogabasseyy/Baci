import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { databaseFixture } from './test-fixtures.ts';

const owner = '10000000-0000-4000-8000-000000000011';
const unrelated = '10000000-0000-4000-8000-000000000012';
const enrollment = '20000000-0000-4000-8000-000000000011';
const merchant = '30000000-0000-4000-8000-000000000011';

test('apex enrollment read requires the exact completed connection and current merchant owner', {
  timeout: 90_000,
}, async () => {
  const fixture = await databaseFixture();
  try {
    const { pool } = fixture;
    await pool.query('CREATE ROLE service_role');
    await pool.query(
      readFileSync(
        new URL(
          '../../../../supabase/migrations/20261204100000_builder_pilot_apex_enrollment_read.sql',
          import.meta.url
        ),
        'utf8'
      )
    );
    await pool.query('INSERT INTO auth.users(id) VALUES($1),($2)', [
      owner,
      unrelated,
    ]);
    await pool.query('INSERT INTO public.merchants(id,user_id) VALUES($1,$2)', [
      merchant,
      owner,
    ]);
    await pool.query(
      `INSERT INTO builder_authorization.connections
         (id,actor_user_id,provider_grant_id,scopes,allowed_merchant_ids,
          allow_create_store,status,revoked_at,expires_at)
       VALUES ($1,$2,$3,ARRAY['storefront.read','storefront.write'],
               ARRAY[$4::uuid],true,'revoked',now(),now()+interval '1 day')`,
      [enrollment, owner, `pilot-private-store:${enrollment}`, merchant]
    );
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE anon');
      await assert.rejects(
        client.query('SELECT public.is_builder_pilot_enrolled($1)', [
          enrollment,
        ]),
        /permission denied/
      );
      await client.query('ROLLBACK');

      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE authenticated');
      const admitted = async (actor: string, id = enrollment) => {
        await client.query(
          "SELECT set_config('request.jwt.claim.sub',$1,true)",
          [actor]
        );
        const result = await client.query<{ admitted: boolean }>(
          'SELECT public.is_builder_pilot_enrolled($1) AS admitted',
          [id]
        );
        return result.rows[0]?.admitted;
      };
      assert.equal(await admitted(owner), true);
      assert.equal(await admitted(unrelated), false);
      assert.equal(
        await admitted(owner, '20000000-0000-4000-8000-000000000099'),
        false
      );
      await client.query('ROLLBACK');

      await fixture.providerPool.query(
        "UPDATE builder_authorization.connections SET status='active',revoked_at=NULL WHERE id=$1",
        [enrollment]
      );
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE authenticated');
      assert.equal(await admitted(owner), false);
      await client.query('ROLLBACK');

      await fixture.providerPool.query(
        "UPDATE builder_authorization.connections SET status='expired' WHERE id=$1",
        [enrollment]
      );
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE authenticated');
      assert.equal(await admitted(owner), false);
      await client.query('ROLLBACK');

      await fixture.providerPool.query(
        "UPDATE builder_authorization.connections SET status='revoked',revoked_at=now() WHERE id=$1",
        [enrollment]
      );
      await pool.query('UPDATE public.merchants SET user_id=$1 WHERE id=$2', [
        unrelated,
        merchant,
      ]);
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE authenticated');
      assert.equal(await admitted(owner), false);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  } finally {
    await fixture.close();
  }
});
