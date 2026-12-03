import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { databaseFixture } from './test-fixtures.ts';

const enrollment = '7b5bd415-8823-4d4c-91c4-6ff3eb8132b7';
const actor = '8654114b-4c4d-44c1-985a-8a2abf375ee6';
const merchant = '643a070c-5828-4f47-bccd-2f5ab1e680ba';
const other = 'b708a6de-848c-4d0f-b4ff-8623439f88bf';
const name = 'experience_authorization.verify_builder_pilot_enrollment';

test('the isolated verifier receives only a boolean for the retired exact provisioning binding', {
  timeout: 90_000,
}, async () => {
  const { pool, providerPool, close } = await databaseFixture();
  try {
    await pool.query(`
      CREATE ROLE service_role;
      CREATE ROLE baci_experience_verifier;
      CREATE SCHEMA experience_authorization;
      GRANT USAGE ON SCHEMA experience_authorization TO baci_experience_verifier;
    `);
    await pool.query(
      readFileSync(
        new URL(
          '../../../../supabase/migrations/20261203131600_verify_builder_pilot_enrollment.sql',
          import.meta.url
        ),
        'utf8'
      )
    );
    await pool.query('INSERT INTO auth.users VALUES ($1)', [actor]);
    await pool.query(
      `
      INSERT INTO builder_authorization.connections (
        id, actor_user_id, provider_grant_id, scopes, allowed_merchant_ids,
        allow_create_store, expires_at
      ) VALUES ($1,$2,$3,ARRAY['storefront.read','storefront.write'],ARRAY[$4::uuid],true,now()+interval '5 minutes')
    `,
      [enrollment, actor, `pilot-private-store:${enrollment}`, merchant]
    );

    await pool.query(
      `
      INSERT INTO builder_authorization.connections (
        id, actor_user_id, provider_grant_id, scopes, allowed_merchant_ids,
        allow_create_store, status, expires_at, revoked_at
      ) VALUES ($1,$2,'fixture-user-authorized-grant',ARRAY['storefront.read','storefront.write'],
        ARRAY[$3::uuid],false,'revoked',now()+interval '5 minutes',now())
    `,
      [other, actor, merchant]
    );

    const grants = await pool.query(
      `
      SELECT
        has_function_privilege('baci_experience_verifier',$1,'EXECUTE') AS verifier,
        has_function_privilege('anon',$1,'EXECUTE') AS anon,
        has_function_privilege('authenticated',$1,'EXECUTE') AS authenticated,
        has_function_privilege('service_role',$1,'EXECUTE') AS service_role,
        has_table_privilege('baci_experience_verifier',
          'builder_authorization.connections','SELECT') AS broker_read
    `,
      [`${name}(uuid,uuid,uuid)`]
    );
    assert.deepEqual(grants.rows[0], {
      verifier: true,
      anon: false,
      authenticated: false,
      service_role: false,
      broker_read: false,
    });

    const verifier = await pool.connect();
    try {
      await verifier.query('SET ROLE baci_experience_verifier');
      async function admits(id: string, user: string, store: string) {
        const result = await verifier.query(
          `SELECT ${name}($1,$2,$3) AS admitted`,
          [id, user, store]
        );
        return result.rows[0]?.admitted;
      }
      assert.equal(await admits(enrollment, actor, merchant), false);
      await providerPool.query(
        `
        UPDATE builder_authorization.connections SET status='revoked', revoked_at=now()
        WHERE id=$1
      `,
        [enrollment]
      );
      assert.equal(await admits(enrollment, actor, merchant), true);
      // A revoked user connection for the same actor and store is a different record.
      assert.equal(await admits(other, actor, merchant), false);
      assert.equal(await admits(enrollment, other, merchant), false);
      assert.equal(await admits(enrollment, actor, other), false);
    } finally {
      verifier.release();
    }
  } finally {
    await close();
  }
});
