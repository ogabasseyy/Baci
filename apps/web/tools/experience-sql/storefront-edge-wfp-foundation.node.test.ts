import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { asActor, experienceSqlFixture } from './fixture.ts';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

test('storefront-edge-wfp-foundation enforces append-only storefront_worker_* audit_logs and resolves edge routing under anon', async () => {
  assert.equal(
    process.env.BACI_BUILDER_LOCAL_PG,
    '1',
    'BACI_BUILDER_LOCAL_PG must be 1'
  );
  const f = await experienceSqlFixture();
  try {
    await f.pool.query(
      readFileSync(
        join(
          REPO_ROOT,
          'supabase/migrations/20261024072905_experience_private_foundation.sql'
        ),
        'utf8'
      )
    );
    await f.pool.query(`
      ALTER TABLE public.merchants ADD COLUMN IF NOT EXISTS slug text;
      CREATE TABLE IF NOT EXISTS public.domains (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        merchant_id uuid NOT NULL REFERENCES public.merchants(id),
        domain text NOT NULL,
        domain_type text NOT NULL,
        status text NOT NULL DEFAULT 'active',
        is_primary boolean DEFAULT false
      );
      CREATE TABLE IF NOT EXISTS public.audit_logs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "timestamp" timestamptz NOT NULL DEFAULT now(),
        user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
        merchant_id uuid REFERENCES public.merchants(id),
        action text NOT NULL,
        resource_type text NOT NULL,
        resource_id text NOT NULL,
        changes jsonb,
        status text NOT NULL,
        error_message text
      );
    `);

    await f.pool.query(
      readFileSync(
        join(
          REPO_ROOT,
          'supabase/migrations/20261206211500_storefront_edge_wfp_foundation.sql'
        ),
        'utf8'
      )
    );

    const ownerId = '11111111-1111-4111-8111-111111111111';
    const otherUserId = '55555555-5555-4555-8555-555555555555';
    const merchantId = '22222222-2222-4222-8222-222222222222';
    const unpubMerchantId = '33333333-3333-4333-8333-333333333333';
    const pendingDomainMerchantId = '44444444-4444-4444-8444-444444444444';
    const switchedIso = '2026-12-06T12:00:00.000Z';
    await f.pool.query(
      `INSERT INTO auth.users (id) VALUES ($1), ($2) ON CONFLICT (id) DO NOTHING`,
      [ownerId, otherUserId]
    );
    await f.pool.query(
      `INSERT INTO public.merchants (id, user_id, slug, is_published, custom_storefront_edge_enabled)
       VALUES
         ($1, $4, 'orbit-gadgets', true, true),
         ($2, NULL, 'draft-store', false, true),
         ($3, NULL, 'pending-domain-store', true, true)`,
      [merchantId, unpubMerchantId, pendingDomainMerchantId, ownerId]
    );
    await f.pool.query(
      `INSERT INTO public.domains (merchant_id, domain, domain_type, status, is_primary, edge_switched_at)
       VALUES
         ($1, 'orbit.example', 'custom', 'active', true, $2),
         ($1, 'shop.orbit.example', 'purchased', 'active', false, $2),
         ($3, 'pending.example', 'custom', 'pending', true, $2)`,
      [merchantId, switchedIso, pendingDomainMerchantId]
    );

    // 1. anon role resolves scalar routing projection + all active domains and filters unpublished / inactive domains
    const client = await f.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE anon');
      const resolved = await client.query(
        `SELECT custom_domain, edge_enabled, edge_switched_at, active_domains
           FROM public.resolve_storefront_edge_routing('orbit-gadgets')`
      );
      const unpublished = await client.query(
        `SELECT custom_domain, edge_enabled, edge_switched_at, active_domains
           FROM public.resolve_storefront_edge_routing('draft-store')`
      );
      const pendingDomain = await client.query(
        `SELECT custom_domain, edge_enabled, edge_switched_at, active_domains
           FROM public.resolve_storefront_edge_routing('pending-domain-store')`
      );
      await client.query('COMMIT');
      assert.equal(resolved.rows.length, 1);
      assert.equal(resolved.rows[0].custom_domain, 'orbit.example');
      assert.deepEqual(resolved.rows[0].active_domains, [
        'orbit.example',
        'shop.orbit.example',
      ]);
      assert.equal(resolved.rows[0].edge_enabled, true);
      assert.ok(resolved.rows[0].edge_switched_at);
      assert.equal(unpublished.rows.length, 0);
      assert.equal(pendingDomain.rows.length, 1);
      assert.equal(pendingDomain.rows[0].custom_domain, null);
      assert.deepEqual(pendingDomain.rows[0].active_domains, []);
    } finally {
      client.release();
    }

    // 1b. Renaming merchants.slug atomically disables custom_storefront_edge_enabled until re-promoted,
    // while p_merchant_id lookup still resolves the new merchant_slug for retained custom-domain descriptors
    await f.pool.query(
      `UPDATE public.merchants SET slug = 'orbit-renamed' WHERE id = $1`,
      [merchantId]
    );
    const renamedCheck = await f.pool.query(
      `SELECT custom_domain, edge_enabled, merchant_slug FROM public.resolve_storefront_edge_routing('orbit-renamed')`
    );
    assert.equal(renamedCheck.rows.length, 1);
    assert.equal(renamedCheck.rows[0].edge_enabled, false);
    assert.equal(renamedCheck.rows[0].custom_domain, 'orbit.example');
    assert.equal(renamedCheck.rows[0].merchant_slug, 'orbit-renamed');

    const byMerchantIdFromStaleSlug = await f.pool.query(
      `SELECT custom_domain, edge_enabled, merchant_slug, active_domains
         FROM public.resolve_storefront_edge_routing('orbit-gadgets', $1)`,
      [merchantId]
    );
    assert.equal(byMerchantIdFromStaleSlug.rows.length, 1);
    assert.equal(byMerchantIdFromStaleSlug.rows[0].edge_enabled, false);
    assert.equal(
      byMerchantIdFromStaleSlug.rows[0].merchant_slug,
      'orbit-renamed'
    );
    assert.equal(
      byMerchantIdFromStaleSlug.rows[0].custom_domain,
      'orbit.example'
    );

    // 2. storefront_worker_* audit_logs rows require both merchant ownership AND private broker attestation (blocking direct PostgREST owner forgery) and are strictly append-only
    const brokerSecret = 'b'.repeat(32);
    await f.pool.query(
      `SELECT private.set_storefront_worker_audit_secret($1)`,
      [brokerSecret]
    );
    await assert.rejects(
      () =>
        f.pool.query(
          `INSERT INTO public.audit_logs (user_id, merchant_id, action, resource_type, resource_id, status)
           VALUES ($1, $2, 'storefront_worker_prod_deploy', 'storefront_worker', 'sf_forged', 'success')`,
          [otherUserId, merchantId]
        ),
      /does not own merchant/
    );
    // Direct merchant-owner INSERT without valid brokerToken is rejected with 42501
    await assert.rejects(
      () =>
        f.pool.query(
          `INSERT INTO public.audit_logs (user_id, merchant_id, action, resource_type, resource_id, changes, status)
           VALUES ($1, $2, 'storefront_worker_prod_deploy', 'storefront_worker', 'sf_owner_forged', '{"brokerAttested":true}'::jsonb, 'success')`,
          [ownerId, merchantId]
        ),
      /broker attestation/
    );
    const inserted = await f.pool.query(
      `INSERT INTO public.audit_logs (user_id, merchant_id, action, resource_type, resource_id, changes, status)
       VALUES ($1, $2, 'storefront_worker_prod_deploy', 'storefront_worker', 'sf_test_1', jsonb_build_object('brokerToken', $3::text, 'namespace', 'baci-storefront-prod'), 'success')
       RETURNING id, changes`,
      [ownerId, merchantId, brokerSecret]
    );
    const workerAuditId = inserted.rows[0].id as string;
    const storedChanges = inserted.rows[0].changes as Record<string, unknown>;
    assert.equal(storedChanges.brokerToken, undefined);
    assert.equal(storedChanges.brokerAttested, true);

    // Zero-downtime secret rotation: p_retain_previous=true accepts both new and previous tokens ONLY within previous_secret_expires_at, then automatically expires old token without a manual false call
    const rotatedSecret = 'r'.repeat(32);
    await f.pool.query(
      `SELECT private.set_storefront_worker_audit_secret($1, true, 900)`,
      [rotatedSecret]
    );
    await f.pool.query(
      `INSERT INTO public.audit_logs (user_id, merchant_id, action, resource_type, resource_id, changes, status)
       VALUES ($1, $2, 'storefront_worker_prod_deploy', 'storefront_worker', 'sf_rot_prev', jsonb_build_object('brokerToken', $3::text), 'success')`,
      [ownerId, merchantId, brokerSecret]
    );
    await f.pool.query(
      `INSERT INTO public.audit_logs (user_id, merchant_id, action, resource_type, resource_id, changes, status)
       VALUES ($1, $2, 'storefront_worker_prod_deploy', 'storefront_worker', 'sf_rot_new', jsonb_build_object('brokerToken', $3::text), 'success')`,
      [ownerId, merchantId, rotatedSecret]
    );
    // Simulate grace-window expiry without calling set_storefront_worker_audit_secret(..., false): old token automatically stops authenticating
    await f.pool.query(
      `UPDATE private.storefront_worker_audit_secret
       SET previous_secret_expires_at = pg_catalog.now() - interval '1 second'
       WHERE id IS TRUE`
    );
    await assert.rejects(
      () =>
        f.pool.query(
          `INSERT INTO public.audit_logs (user_id, merchant_id, action, resource_type, resource_id, changes, status)
           VALUES ($1, $2, 'storefront_worker_prod_deploy', 'storefront_worker', 'sf_rot_auto_expired', jsonb_build_object('brokerToken', $3::text), 'success')`,
          [ownerId, merchantId, brokerSecret]
        ),
      /broker attestation/
    );
    // Explicit p_retain_previous=false revokes immediately with zero grace window
    const emergencySecret = 'e'.repeat(32);
    await f.pool.query(
      `SELECT private.set_storefront_worker_audit_secret($1, false)`,
      [emergencySecret]
    );
    await assert.rejects(
      () =>
        f.pool.query(
          `INSERT INTO public.audit_logs (user_id, merchant_id, action, resource_type, resource_id, changes, status)
           VALUES ($1, $2, 'storefront_worker_prod_deploy', 'storefront_worker', 'sf_rot_immediate_revoked', jsonb_build_object('brokerToken', $3::text), 'success')`,
          [ownerId, merchantId, rotatedSecret]
        ),
      /broker attestation/
    );

    // Broker-attested set_storefront_edge_serving_state enforces authenticated owner session claims under SECURITY DEFINER, flips custom_storefront_edge_enabled + domains.edge_switched_at, and rejects unauthenticated/claimless/cross-tenant calls
    const roleClient = await f.pool.connect();
    try {
      // 1. Direct DB call with no JWT claims fails closed even with valid emergencySecret
      await assert.rejects(
        () =>
          roleClient.query(
            `SELECT public.set_storefront_edge_serving_state($1, true, $2, '2026-12-10T00:00:00Z'::timestamptz)`,
            [merchantId, emergencySecret]
          ),
        (err: { code?: string; message?: string }) =>
          err.code === '42501' &&
          /actor does not own merchant/.test(err.message ?? '')
      );
      // 2. PostgREST authenticated role with no user sub claim fails closed with 42501 even with valid emergencySecret
      await roleClient.query('BEGIN');
      try {
        await roleClient.query('SET LOCAL ROLE authenticated');
        await roleClient.query(
          `SELECT set_config('request.jwt.claims', '{"role":"authenticated"}', true)`
        );
        await assert.rejects(
          () =>
            roleClient.query(
              `SELECT public.set_storefront_edge_serving_state($1, true, $2, '2026-12-10T00:00:00Z'::timestamptz)`,
              [merchantId, emergencySecret]
            ),
          (err: { code?: string; message?: string }) =>
            err.code === '42501' &&
            /actor does not own merchant/.test(err.message ?? '')
        );
      } finally {
        await roleClient.query('ROLLBACK');
      }
      // 3. Cross-tenant authenticated user cannot toggle another merchant's serving state
      await assert.rejects(
        () =>
          asActor(roleClient, otherUserId, () =>
            roleClient.query(
              `SELECT public.set_storefront_edge_serving_state($1, true, $2, '2026-12-10T00:00:00Z'::timestamptz)`,
              [merchantId, emergencySecret]
            )
          ),
        (err: { code?: string; message?: string }) =>
          err.code === '42501' &&
          /actor does not own merchant/.test(err.message ?? '')
      );
      // 4. Owner with invalid broker token is rejected
      await assert.rejects(
        () =>
          asActor(roleClient, ownerId, () =>
            roleClient.query(
              `SELECT public.set_storefront_edge_serving_state($1, true, 'bad-token', '2026-12-10T00:00:00Z'::timestamptz)`,
              [merchantId]
            )
          ),
        /broker attestation/
      );
      // 5. Owner with valid broker token enables edge serving state and records worker audit log without sending brokerToken in p_changes
      await asActor(roleClient, ownerId, () =>
        roleClient.query(
          `SELECT public.set_storefront_edge_serving_state($1, true, $2, '2026-12-10T00:00:00Z'::timestamptz)`,
          [merchantId, emergencySecret]
        )
      );
      await assert.rejects(
        () =>
          asActor(roleClient, otherUserId, () =>
            roleClient.query(
              `SELECT public.record_storefront_worker_audit_log($1, 'storefront_worker_prod_deploy', 'sf_rpc_cross', 'success', $2, '{"environment":"production"}'::jsonb)`,
              [merchantId, emergencySecret]
            )
          ),
        (err: { code?: string }) => err.code === '42501'
      );
      await asActor(roleClient, ownerId, () =>
        roleClient.query(
          `SELECT public.record_storefront_worker_audit_log($1, 'storefront_worker_prod_deploy', 'sf_rpc_attested', 'success', $2, '{"environment":"production"}'::jsonb)`,
          [merchantId, emergencySecret]
        )
      );
      const rpcAuditRes = await f.pool.query(
        `SELECT changes FROM public.audit_logs WHERE resource_id = 'sf_rpc_attested'`
      );
      assert.equal(rpcAuditRes.rows[0].changes.brokerToken, undefined);
      assert.equal(rpcAuditRes.rows[0].changes.brokerAttested, true);
    } finally {
      roleClient.release();
    }
    const afterBrokerEnable = await f.pool.query(
      `SELECT edge_enabled, edge_switched_at
       FROM public.resolve_storefront_edge_routing(NULL, $1::uuid)`,
      [merchantId]
    );
    assert.equal(afterBrokerEnable.rows[0].edge_enabled, true);
    assert.ok(afterBrokerEnable.rows[0].edge_switched_at);

    // Isolated-only merchant (no custom/purchased rows in public.domains) also receives merchant-level edge_switched_at
    const isolatedMerchantId = '00000000-0000-4000-8000-000000000109';
    await f.pool.query(
      `INSERT INTO public.merchants (id, user_id, slug, is_published)
       VALUES ($1, $2, 'isolated-only', true)`,
      [isolatedMerchantId, otherUserId]
    );
    const isoClient = await f.pool.connect();
    try {
      await asActor(isoClient, otherUserId, () =>
        isoClient.query(
          `SELECT public.set_storefront_edge_serving_state($1, true, $2, '2026-12-10T01:00:00Z'::timestamptz)`,
          [isolatedMerchantId, emergencySecret]
        )
      );
      const isolatedRouting = await f.pool.query(
        `SELECT custom_domain, edge_enabled, edge_switched_at
         FROM public.resolve_storefront_edge_routing('isolated-only', NULL)`
      );
      assert.equal(isolatedRouting.rows[0].custom_domain, null);
      assert.equal(isolatedRouting.rows[0].edge_enabled, true);
      assert.ok(isolatedRouting.rows[0].edge_switched_at);
      await asActor(isoClient, otherUserId, () =>
        isoClient.query(
          `SELECT public.set_storefront_edge_serving_state($1, false, $2, NULL, true)`,
          [isolatedMerchantId, emergencySecret]
        )
      );
    } finally {
      isoClient.release();
    }
    const clearedIsolated = await f.pool.query(
      `SELECT edge_enabled, edge_switched_at
       FROM public.resolve_storefront_edge_routing('isolated-only', NULL)`
    );
    assert.equal(clearedIsolated.rows[0].edge_enabled, false);
    assert.equal(clearedIsolated.rows[0].edge_switched_at, null);

    // resolve_storefront_preview_routing never discloses merchant_slug or unpublished merchant existence without an active broker-attested 64-hex preview buildDigest, and revokes upon storefront_worker_unpublish
    const previewDigest = 'f'.repeat(64);
    const unattestedProbe = await f.pool.query(
      `SELECT * FROM public.resolve_storefront_preview_routing($1::uuid, 'draft-store', $2)`,
      [unpubMerchantId, previewDigest]
    );
    assert.equal(unattestedProbe.rows.length, 0);
    assert.equal(
      (
        await f.pool.query(
          `SELECT * FROM public.resolve_storefront_preview_routing($1::uuid, 'orbit-renamed', $2)`,
          [merchantId, previewDigest]
        )
      ).rows.length,
      0
    );
    await f.pool.query(
      `INSERT INTO public.audit_logs (user_id, merchant_id, action, resource_type, resource_id, status, changes)
       VALUES ($1, $2, 'storefront_worker_preview_deploy', 'storefront_worker', 'sf_preview_1', 'success',
               jsonb_build_object('brokerToken', $3::text, 'buildDigest', $4::text))`,
      [ownerId, merchantId, emergencySecret, previewDigest]
    );
    const wrongSlugProbe = await f.pool.query(
      `SELECT * FROM public.resolve_storefront_preview_routing($1::uuid, 'wrong-slug', $2)`,
      [merchantId, previewDigest]
    );
    assert.equal(wrongSlugProbe.rows.length, 0);
    const previewState = await f.pool.query(
      `SELECT * FROM public.resolve_storefront_preview_routing($1::uuid, 'orbit-renamed', $2)`,
      [merchantId, previewDigest]
    );
    assert.equal(previewState.rows.length, 1);
    assert.deepEqual(Object.keys(previewState.rows[0]), ['is_published']);
    assert.equal(previewState.rows[0].is_published, true);
    await f.pool.query(
      `INSERT INTO public.audit_logs (user_id, merchant_id, action, resource_type, resource_id, status, changes)
       VALUES ($1, $2, 'storefront_worker_unpublish', 'storefront_worker', 'sf_unpub_1', 'success',
               jsonb_build_object('brokerToken', $3::text))`,
      [ownerId, merchantId, emergencySecret]
    );
    const revokedPreview = await f.pool.query(
      `SELECT * FROM public.resolve_storefront_preview_routing($1::uuid, 'orbit-renamed', $2)`,
      [merchantId, previewDigest]
    );
    assert.equal(revokedPreview.rows.length, 0);

    await assert.rejects(
      () =>
        f.pool.query(
          `UPDATE public.audit_logs SET status = 'tampered' WHERE id = $1`,
          [workerAuditId]
        ),
      /append-only/
    );
    await assert.rejects(
      () =>
        f.pool.query(`DELETE FROM public.audit_logs WHERE id = $1`, [
          workerAuditId,
        ]),
      /append-only/
    );

    // 3. Unrelated audit_logs rows cannot be mutated into storefront_worker_* records
    const otherInserted = await f.pool.query(
      `INSERT INTO public.audit_logs (user_id, merchant_id, action, resource_type, resource_id, status)
       VALUES ($1, $2, 'other_action', 'other_resource', 'r1', 'success')
       RETURNING id`,
      [ownerId, merchantId]
    );
    const otherId = otherInserted.rows[0].id as string;
    await assert.rejects(
      () =>
        f.pool.query(
          `UPDATE public.audit_logs SET action = 'storefront_worker_rollback' WHERE id = $1`,
          [otherId]
        ),
      /append-only/
    );
    await assert.rejects(
      () => f.pool.query(`TRUNCATE TABLE public.audit_logs`),
      /append-only/
    );
    // Verify NULL resource_type and NULL action non-worker rows are also pruned cleanly under SQL three-valued logic
    await f.pool.query(
      `ALTER TABLE public.audit_logs ALTER COLUMN resource_type DROP NOT NULL, ALTER COLUMN action DROP NOT NULL`
    );
    const nullNonWorkerInsert = await f.pool.query(
      `INSERT INTO public.audit_logs (user_id, merchant_id, action, resource_type, resource_id, status)
       VALUES ($1, $2, NULL, 'legacy_nullable', 'r_null_action', 'success'),
              ($1, $2, 'legacy_action', NULL, 'r_null_resource', 'success'),
              ($1, $2, NULL, NULL, 'r_both_null', 'success')
       RETURNING id`,
      [ownerId, merchantId]
    );
    assert.equal(nullNonWorkerInsert.rows.length, 3);
    const prunedCount = await f.pool.query(
      `SELECT private.prune_non_worker_audit_logs(now() + interval '1 minute') AS deleted`
    );
    assert.ok(Number(prunedCount.rows[0].deleted) >= 4);
    const remainingNonWorkerRows = await f.pool.query(
      `SELECT count(*)::int AS cnt FROM public.audit_logs WHERE COALESCE(resource_type, '') <> 'storefront_worker'`
    );
    assert.equal(remainingNonWorkerRows.rows[0].cnt, 0);
    const remainingWorkerRows = await f.pool.query(
      `SELECT count(*)::int AS cnt FROM public.audit_logs WHERE resource_type = 'storefront_worker'`
    );
    assert.ok(remainingWorkerRows.rows[0].cnt >= 1);
    const anonTrunc = await f.pool.connect();
    try {
      await anonTrunc.query('BEGIN');
      await anonTrunc.query('SET LOCAL ROLE authenticated');
      await assert.rejects(
        () => anonTrunc.query(`TRUNCATE TABLE public.audit_logs`),
        /permission denied/
      );
      await anonTrunc.query('ROLLBACK');
    } finally {
      anonTrunc.release();
    }
  } finally {
    await f.close();
  }
});
