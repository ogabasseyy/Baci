-- Source-only receipt authority. No transport, scheduler activation, or signer.
BEGIN;

-- A changed canonical association must not permit resending the same order.
ALTER TABLE jumia_order_private.notification_receipt
  ADD CONSTRAINT jumia_order_notification_external_once UNIQUE (environment, merchant_id, shop_id, marketplace_key, order_id),
  ADD COLUMN attempt_lease_id uuid NOT NULL,
  ADD COLUMN attempt_expires_at timestamptz NOT NULL CHECK (isfinite(attempt_expires_at) AND attempt_expires_at>attempted_at);

CREATE OR REPLACE FUNCTION jumia_order_private.allowed(p_op text,p_lease uuid,p_env text,p_order text) RETURNS boolean
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE c jsonb; h jsonb; t numeric:=extract(epoch FROM clock_timestamp());
BEGIN
  IF session_user<>'authenticator' OR current_setting('role')<>'jumia_order_scheduler'
    OR current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
    OR current_setting('request.method',true) COLLATE "C" IS DISTINCT FROM 'POST' THEN RETURN false; END IF;
  h:=coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}');
  IF jsonb_typeof(h) IS DISTINCT FROM 'object' OR EXISTS (SELECT FROM jsonb_each(h) x WHERE lower(x.key COLLATE "C")='prefer'
    AND (jsonb_typeof(x.value)<>'string' OR lower((x.value #>> '{}') COLLATE "C") ~ '(^|[^[:alnum:]_])tx([^[:alnum:]_]|$)')) THEN RETURN false; END IF;
  c:=current_setting('request.jwt.claims',true)::jsonb;
  RETURN (jsonb_typeof(c)='object' AND (c->>'role') COLLATE "C"='jumia_order_scheduler'
    AND (c->>'aud') COLLATE "C"='jumia-order-storage' AND (c->>'operation') COLLATE "C"=p_op
    AND (c->>'lease') COLLATE "C"=p_lease::text AND (c->>'environment') COLLATE "C"=p_env
    AND (p_op IN ('cache','notification_claim','notification_confirm') AND jsonb_typeof(c->'order_id')='string' AND (c->>'order_id') COLLATE "C"=p_order
      OR p_op='finish' AND NOT c ? 'order_id' AND p_order IS NULL)
    AND jsonb_typeof(c->'iat')='number' AND jsonb_typeof(c->'exp')='number'
    AND (c->>'iat') COLLATE "C" ~ '^[1-9][0-9]{0,10}$' AND (c->>'exp') COLLATE "C" ~ '^[1-9][0-9]{0,10}$'
    AND (c->>'iat')::numeric<=t AND (c->>'exp')::numeric>t AND (c->>'exp')::numeric-(c->>'iat')::numeric<=15) IS TRUE;
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;

CREATE FUNCTION public.write_jumia_order_scheduler_notification(
  p_lease_id uuid, p_order_id text, p_baci_order_id uuid, p_attempt_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  l jumia_order_private.lease%ROWTYPE;
  m jumia_order_private.member%ROWTYPE;
  claims jsonb;
  op text:=CASE WHEN p_attempt_id IS NULL THEN 'notification_claim' ELSE 'notification_confirm' END;
  deadline timestamptz;
  claim_deadline timestamptz;
  claim_time timestamptz;
  attempt uuid;
  legacy_sent boolean;
  reply jsonb;
BEGIN
  claims:=current_setting('request.jwt.claims',true)::jsonb;
  IF NOT jumia_order_private.allowed(op,p_lease_id,claims->>'environment',p_order_id)
    OR p_baci_order_id IS NULL
    OR (claims->>'canonical_id') COLLATE "C" IS DISTINCT FROM p_baci_order_id::text
    OR octet_length(p_order_id) NOT BETWEEN 1 AND 256 THEN RETURN NULL; END IF;
  SELECT * INTO l FROM jumia_order_private.lease WHERE id=p_lease_id AND environment=claims->>'environment'
    AND state='open' FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  deadline:=jumia_order_private.lock_scope(l);
  IF deadline IS NULL THEN RETURN NULL; END IF;
  deadline:=least(deadline,to_timestamp((claims->>'exp')::double precision));
  SELECT * INTO m FROM jumia_order_private.member WHERE lease_id=l.id AND order_id=p_order_id
    AND baci_order_id=p_baci_order_id AND written_digest IS NOT NULL FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM FROM public.orders o WHERE o.id=m.baci_order_id AND o.xmin=m.canonical_xmin AND o.merchant_id=l.merchant_id
    AND o.external_id=m.order_id AND o.external_source='jumia' AND o.import_metadata @> jsonb_build_object(
      'platform','jumia','shopId',l.shop_id,'marketplaceKey',l.marketplace_key,'jumiaOrderId',m.order_id) FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT j.notification_sent INTO legacy_sent FROM public.jumia_orders j WHERE j.id=m.cache_id AND j.xmin=m.cache_xmin
    AND j.baci_order_id=m.baci_order_id AND j.merchant_id=l.merchant_id AND j.jumia_order_id=m.order_id
    AND j.jumia_shop_id=l.shop_id AND j.marketplace_key=l.marketplace_key FOR SHARE NOWAIT;
  IF NOT FOUND OR clock_timestamp()>=deadline THEN RETURN NULL; END IF;

  IF p_attempt_id IS NULL THEN
    -- Only this new INSERT may release a send permit. A lost claim response
    -- leaves the attempt pending; never return an old permit, even on renewal.
    IF legacy_sent IS NOT TRUE THEN
      claim_time:=clock_timestamp();
      IF claim_time>=deadline THEN RETURN NULL; END IF;
      INSERT INTO jumia_order_private.notification_receipt (environment,merchant_id,shop_id,marketplace_key,order_id,
        baci_order_id,attempt_id,attempted_at,attempt_lease_id,attempt_expires_at)
        VALUES (l.environment,l.merchant_id,l.shop_id,l.marketplace_key,m.order_id,m.baci_order_id,
          gen_random_uuid(),claim_time,l.id,deadline)
        ON CONFLICT DO NOTHING RETURNING attempt_id INTO attempt;
    END IF;
    IF attempt IS NOT NULL THEN
      reply:=jsonb_build_object('status','claimed','attemptId',attempt,'expiresAt',floor(extract(epoch FROM deadline)*1000)::bigint);
    ELSE
      -- A legacy flag is not a scoped delivery receipt and cannot unlock the cursor.
      PERFORM FROM jumia_order_private.notification_receipt n WHERE n.environment=l.environment AND n.merchant_id=l.merchant_id
        AND n.shop_id=l.shop_id AND n.marketplace_key=l.marketplace_key AND n.order_id=m.order_id
        AND n.baci_order_id=m.baci_order_id AND n.delivered_at<=clock_timestamp() FOR SHARE NOWAIT;
      IF FOUND THEN reply:='{"status":"delivered"}'; END IF;
    END IF;
  ELSE
    -- A fresh confirmation capability cannot extend an expired send permit.
    SELECT n.attempt_expires_at INTO claim_deadline FROM jumia_order_private.notification_receipt n
      WHERE n.attempt_id=p_attempt_id AND n.attempt_lease_id=l.id AND n.environment=l.environment
        AND n.merchant_id=l.merchant_id AND n.shop_id=l.shop_id AND n.marketplace_key=l.marketplace_key
        AND n.order_id=m.order_id AND n.baci_order_id=m.baci_order_id AND n.delivered_at IS NULL
      FOR UPDATE NOWAIT;
    IF NOT FOUND THEN RETURN NULL; END IF;
    deadline:=least(deadline,claim_deadline);
    IF clock_timestamp()>=deadline THEN RETURN NULL; END IF;
    UPDATE jumia_order_private.notification_receipt n SET delivered_at=clock_timestamp()
      WHERE n.environment=l.environment AND n.merchant_id=l.merchant_id AND n.shop_id=l.shop_id
        AND n.marketplace_key=l.marketplace_key AND n.order_id=m.order_id AND n.baci_order_id=m.baci_order_id
        AND n.attempt_id=p_attempt_id AND n.attempt_lease_id=l.id AND n.delivered_at IS NULL;
    IF FOUND THEN reply:='{"status":"delivered"}'; END IF;
  END IF;

  -- Roll back any provisional write rather than return a stale claim/receipt.
  IF clock_timestamp()<l.opened_at OR clock_timestamp()>=deadline
    OR NOT jumia_order_private.allowed(op,l.id,l.environment,m.order_id)
    OR private.merchant_has_marketplace_sync_v1(l.merchant_id,clock_timestamp()) IS NOT TRUE THEN
    RAISE lock_not_available;
  END IF;
  RETURN reply;
EXCEPTION WHEN data_exception OR lock_not_available THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.write_jumia_order_scheduler_notification(uuid,text,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler;
GRANT EXECUTE ON FUNCTION public.write_jumia_order_scheduler_notification(uuid,text,uuid,uuid)
  TO jumia_order_scheduler;
COMMIT;
