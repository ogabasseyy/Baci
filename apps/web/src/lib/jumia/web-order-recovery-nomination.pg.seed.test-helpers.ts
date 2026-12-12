import type { Client } from 'pg';

export const checkpoint = '2004-01-01T12:40:00Z';
export type Mode = 'self_authorization' | 'oauth';
type Seed = {
  scope: {
    environment: 'staging';
    merchantId: string;
    integrationId: string;
    shopId: string;
    grantRevision: string;
    connectionType: Mode;
    countryCode?: string;
    marketplaceKey?: string;
    authorizationId?: string;
    familyId?: string;
  };
  observationId: string;
};

const seedSql = `
CREATE FUNCTION pg_temp.seal_order_fixture(p_scope jsonb,p_countries jsonb) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE permit jsonb:=jumia_operational_private.open_observation(p_scope); at_ms bigint;
BEGIN
  ASSERT permit IS NOT NULL;
  PERFORM pg_sleep_for(interval '2 milliseconds');
  at_ms:=jumia_operational_private.now_ms();
  ASSERT jumia_operational_private.record_observation(jsonb_build_object(
    'leaseId',permit->'leaseId','scope',p_scope,'shopId',p_scope->'shopId','orderCountries',p_countries,
    'stockMarketplace',NULL,'observedAt',at_ms,'expiresAt',least(at_ms+10000,(permit->>'expiresAt')::bigint)));
  RETURN (permit->>'leaseId')::uuid;
END $$;

CREATE FUNCTION pg_temp.seed_order_fixture(p_mode text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); i uuid:=gen_random_uuid();
  s uuid:=gen_random_uuid(); auth_id uuid:=gen_random_uuid(); family_id uuid:=gen_random_uuid();
  exchange_id uuid:=gen_random_uuid(); scope jsonb; countries jsonb; sampled timestamptz;
  binding bytea:=sha256('fixture binding'::bytea); envelope bytea:=sha256('fixture envelope'::bytea);
BEGIN
  ASSERT p_mode IN ('self_authorization','oauth');
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,u||'@example.test','Order socket fixture',u::text,'pro','[]');
  scope:=jsonb_build_object('merchantId',m,'integrationId',i,'shopId',s,'environment','staging','connectionType',p_mode);
  IF p_mode='self_authorization' THEN
    INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
      VALUES(auth_id,m,encode(sha256(gen_random_uuid()::text::bytea),'hex'),repeat('s',64),clock_timestamp()+interval '1 hour',3);
    INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
      is_active,connection_method,jumia_authorization_id,last_sync_at,sync_error,sync_config)
      VALUES(i,m,'jumia',s::text,'market-ng','NG',true,'self_authorization',auth_id,'2099-01-01Z','unchanged fixture error','{"orders":true}');
    scope:=scope||jsonb_build_object('authorizationId',auth_id,'grantRevision','3','countryCode','NG','marketplaceKey','market-ng');
    countries:='["NG"]';
    ASSERT jumia_order_private.enroll_native_order_checkpoint(
      scope,pg_temp.seal_order_fixture(scope,countries),'2004-01-01T12:34:56Z');
  ELSE
    INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
      is_active,connection_method,jumia_authorization_id,last_sync_at,sync_error,sync_config)
      VALUES(i,m,'jumia',s::text,'oauth','GH',true,'oauth',NULL,'2099-01-01Z','unchanged fixture error','{"orders":true}');
    sampled:=clock_timestamp();
    INSERT INTO jumia_oauth_private.verified_exchange(id,family_id,merchant_id,environment,client_binding,shop_count,
      sealed_sha256,verified_at,expires_at,token_expires_at)
      VALUES(exchange_id,family_id,m,'staging',binding,1,sha256(envelope),sampled,sampled+interval '20 seconds',sampled+interval '1 hour');
    INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id) VALUES(exchange_id,i,s);
    ASSERT jumia_oauth_private.enroll_family(exchange_id,m,'staging',binding,envelope)=family_id;
    scope:=scope||jsonb_build_object('familyId',family_id,'grantRevision','1');
    countries:='["KE","NG"]';
    ASSERT jumia_order_private.record_native_oauth_order_authority(pg_temp.seal_order_fixture(scope,countries),scope);
    ASSERT jumia_order_private.enroll_native_oauth_order_checkpoint(
      scope,pg_temp.seal_order_fixture(scope,countries),'2004-01-01T12:34:56Z');
  END IF;
  RETURN jsonb_build_object('scope',scope,'observationId',pg_temp.seal_order_fixture(scope,countries));
END $$;
`;

export async function seedOrder(observer: Client, mode: Mode): Promise<Seed> {
  await observer.query('SET plpgsql.check_asserts=on');
  await observer.query("SET synchronous_commit='on'");
  await observer.query(seedSql);
  const { rows } = await observer.query<{ seed: Seed }>(
    'SELECT pg_temp.seed_order_fixture($1) AS seed',
    [mode]
  );
  if (!rows[0]) throw Error('Missing committed order fixture seed');
  return rows[0].seed;
}

export function readOrderFixtureStorage(db: Client, integration: string) {
  return {
    async legacyStamp() {
      const { rows } = await db.query<{ stamp: string }>(
        'SELECT ROW(i.xmin,i.ctid,to_jsonb(i))::text AS stamp FROM public.marketplace_integrations i WHERE i.id=$1',
        [integration]
      );
      return rows[0]?.stamp;
    },
    async stored() {
      const catalog = await db.query<{
        attempts: boolean;
        deliveries: boolean;
      }>(
        `SELECT to_regclass('jumia_order_private.native_oauth_notification_attempt') IS NOT NULL AS attempts,
          to_regclass('jumia_order_private.native_oauth_notification_delivery') IS NOT NULL AS deliveries`
      );
      const ledger = catalog.rows[0];
      if (!ledger || ledger.attempts !== ledger.deliveries)
        throw Error('Incomplete fixture OAuth notification ledger');
      const { rows } = await db.query(
        `SELECT to_char(c.completed_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS completed,
          c.completed_lease_id AS "completedLease", l.state AS "windowState",
          (SELECT count(*)::int FROM jumia_order_private.lease p WHERE p.integration_id=l.integration_id) AS generations,
          (SELECT count(*)::int FROM jumia_order_private.work_import r WHERE r.window_id=l.work_window_id) AS imports,
          (SELECT count(*)::int FROM public.jumia_orders p WHERE p.merchant_id=l.merchant_id) AS caches,
          (SELECT count(*)::int FROM public.order_items p JOIN public.orders o ON o.id=p.order_id WHERE o.merchant_id=l.merchant_id) AS items,
          (SELECT count(*)::int FROM jumia_order_private.notification_receipt n WHERE n.merchant_id=l.merchant_id) AS attempts,
          (SELECT count(*)::int FROM jumia_order_private.notification_receipt n WHERE n.merchant_id=l.merchant_id AND n.delivered_at IS NOT NULL) AS delivered,
          ${
            ledger.attempts
              ? `(SELECT count(*)::int FROM jumia_order_private.native_oauth_notification_attempt n
                  WHERE n.environment=l.environment AND n.merchant_id=l.merchant_id
                    AND n.shop_id::text=l.shop_id AND n.integration_id=l.integration_id)`
              : 'NULL::int'
          } AS "oauthAttempts",
          ${
            ledger.deliveries
              ? `(SELECT count(*)::int FROM jumia_order_private.native_oauth_notification_delivery d
                  JOIN jumia_order_private.native_oauth_notification_attempt n USING(attempt_id)
                  WHERE n.environment=l.environment AND n.merchant_id=l.merchant_id
                    AND n.shop_id::text=l.shop_id AND n.integration_id=l.integration_id)`
              : 'NULL::int'
          } AS "oauthDelivered",
          coalesce((SELECT jsonb_agg(jsonb_build_object('orderId',m.order_id,'country',to_jsonb(m)->'country_code') ORDER BY m.order_id)
            FROM jumia_order_private.work_member m WHERE m.window_id=l.work_window_id),'[]'::jsonb) AS manifests
        FROM jumia_order_private.native_checkpoint c JOIN jumia_order_private.lease l ON l.integration_id=c.integration_id
        WHERE c.integration_id=$1 ORDER BY l.opened_at DESC LIMIT 1`,
        [integration]
      );
      if (!rows[0]) throw Error('Missing stored nominated order state');
      return { ...rows[0], oauthLedgerPresent: ledger.attempts };
    },
  };
}
