#!/usr/bin/env bash
set -euo pipefail

worktree="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
postgres_bin="${POSTGRES_BIN:-/opt/homebrew/opt/postgresql@18/bin}"
scratch="$(mktemp -d /tmp/baci-santa-sql.XXXXXX)"
socket="$scratch/socket"
port="${POSTGRES_PORT:-55471}"
cleanup() {
  if [[ -f "$scratch/pgdata/postmaster.pid" ]]; then
    "$postgres_bin/pg_ctl" -D "$scratch/pgdata" -m immediate stop >/dev/null 2>&1 || true
  fi
  find "$scratch" -depth -delete
}
trap cleanup EXIT INT TERM

mkdir "$socket"
"$postgres_bin/initdb" -D "$scratch/pgdata" -A trust -U santa_harness --no-locale >/dev/null
"$postgres_bin/pg_ctl" -D "$scratch/pgdata" -o "-k '$socket' -h '' -p $port" -l "$scratch/pg.log" start >/dev/null
psql=("$postgres_bin/psql" -Xq -v ON_ERROR_STOP=1 -h "$socket" -p "$port" -U santa_harness -d postgres)

# Minimal dependency tables for the real goal-creation RPC and the Santa migration.
"${psql[@]}" <<'SQL'
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  'SELECT nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS
  'SELECT nullif(current_setting(''request.jwt.claim.role'', true), '''')';
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE TABLE public.merchants (id uuid PRIMARY KEY, slug text, business_name text, is_published boolean NOT NULL DEFAULT true);
CREATE TABLE public.customers (id uuid PRIMARY KEY, merchant_id uuid, user_id uuid);
CREATE TABLE public.products (id uuid PRIMARY KEY, merchant_id uuid, name text, status text, price numeric);
CREATE TABLE public.product_variants (
  id uuid PRIMARY KEY, merchant_id uuid, product_id uuid, price_override numeric,
  is_inventory_anchor boolean, attributes jsonb, sku text
);
-- Mimic the public variant lookup's exclusion of internal inventory anchors.
CREATE FUNCTION public.get_storefront_product_variants(uuid[])
RETURNS TABLE(id uuid, price_override numeric, attributes jsonb, sku text) LANGUAGE sql STABLE AS
  'SELECT v.id, v.price_override, v.attributes, v.sku FROM public.product_variants v WHERE v.product_id=ANY($1) AND v.is_inventory_anchor IS NOT TRUE';
CREATE TABLE public.merchant_feature_settings (
  merchant_id uuid PRIMARY KEY, customer_device_savings_enabled boolean,
  customer_device_savings_auto_debit_enabled boolean
);
CREATE TABLE public.customer_savings_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  product_id uuid NOT NULL, variant_id uuid, title text, product_snapshot jsonb, target_amount numeric(12,2) NOT NULL,
  current_amount numeric(12,2) NOT NULL DEFAULT 0, initial_contribution_amount numeric(12,2) NOT NULL DEFAULT 0,
  contribution_amount numeric(12,2), contribution_frequency text NOT NULL, preferred_debit_time time,
  start_date date NOT NULL, maturity_date date NOT NULL, source_mode text NOT NULL, saved_payment_method_id uuid,
  status text NOT NULL DEFAULT 'active', terms_accepted_at timestamptz, non_withdrawable_accepted_at timestamptz,
  completed_at timestamptz, updated_at timestamptz,
  auto_debit_authorized_at timestamptz, early_end_fee_accepted_at timestamptz, break_fee_percent numeric,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now(),
  goal_idempotency_key text, goal_request_fingerprint text,
  UNIQUE(merchant_id, customer_id, goal_idempotency_key)
);
CREATE TABLE public.customer_saved_payment_methods (
  id uuid PRIMARY KEY, merchant_id uuid, customer_id uuid, provider text, is_active boolean, reusable boolean
);
CREATE TABLE public.customer_wallets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), merchant_id uuid, customer_id uuid,
  available_balance numeric, updated_at timestamptz
);
CREATE TABLE public.customer_wallet_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), wallet_id uuid, customer_id uuid, merchant_id uuid,
  type text, amount numeric, balance_after numeric, source_type text, source_id uuid, status text, description text, metadata jsonb
);
CREATE TABLE public.transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), merchant_id uuid, order_id uuid, gateway text, transaction_type text,
  amount numeric, currency text, description text, platform_fee numeric, merchant_amount numeric,
  status text, gateway_reference text, gateway_response jsonb, metadata jsonb, updated_at timestamptz,
  UNIQUE (gateway, gateway_reference)
);
CREATE TABLE public.customer_savings_contributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), goal_id uuid, merchant_id uuid, customer_id uuid, wallet_transaction_id uuid,
  transaction_id uuid, amount numeric, source_type text, status text, processed_at timestamptz,
  failed_at timestamptz, failure_reason text, idempotency_key text, metadata jsonb, updated_at timestamptz, scheduled_for timestamptz,
  UNIQUE (merchant_id, idempotency_key)
);
GRANT ALL ON public.transactions, public.customer_savings_contributions, public.customer_savings_goals TO service_role;
GRANT SELECT ON public.customer_saved_payment_methods TO service_role;
GRANT ALL ON public.customer_wallet_transactions TO service_role;
CREATE TABLE public.reconciliation_review (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), issue_type text, merchant_id uuid, txn_id uuid,
  paystack_ref text, reason text, metadata jsonb, resolved_at timestamptz, resolution_notes text
);
CREATE UNIQUE INDEX reconciliation_review_open_test_idx
  ON public.reconciliation_review (issue_type, txn_id) WHERE resolved_at IS NULL;
GRANT ALL ON public.reconciliation_review TO service_role;
CREATE TABLE public.customer_savings_events (goal_id uuid, merchant_id uuid, customer_id uuid, event_type text, actor_type text, metadata jsonb);
SQL

"${psql[@]}" -f "$worktree/supabase/migrations/20261008095400_legacy_savings_primary_capacity_fence.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261105190000_fix_savings_goal_create_null_status.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204110000_santa_savings_challenge.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204173520_honor_santa_savings_discovery_settings.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204174559_release_unsent_santa_savings_debit_claims.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204191407_fence_and_recover_santa_debit_preparations.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204193100_guard_santa_debit_live_amount_and_receipt.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204195045_retire_expired_prior_day_santa_debits.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204195614_expose_santa_savings_exact_cutoff.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204204644_authorize_santa_debits_with_worker_receipt.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204210642_reconcile_stale_santa_debit_authorizations.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204221111_expose_santa_savings_exact_opening.sql"

"${psql[@]}" -v santa_unsent_checks="$worktree/tools/test/santa-savings-unsent-debit.sql" \
  -v santa_reconciliation_checks="$worktree/tools/test/santa-savings-debit-reconciliation.sql" \
  -v santa_aging_checks="$worktree/tools/test/santa-savings-debit-aging.sql" <<'SQL'
INSERT INTO public.merchants VALUES ('10000000-0000-4000-8000-000000000001','ogabassey','Ogabassey QA');
INSERT INTO public.customers VALUES
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001'),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002'),
 ('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003');
INSERT INTO public.products VALUES ('40000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','iPhone 15 QA','active',778750);
INSERT INTO public.merchant_feature_settings VALUES ('10000000-0000-4000-8000-000000000001',true,true);
INSERT INTO public.customer_saved_payment_methods VALUES ('50000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','paystack',true,true);
INSERT INTO public.customer_saved_payment_methods VALUES ('50000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000003','paystack',true,true);
INSERT INTO public.santa_savings_campaigns (merchant_id) VALUES ('10000000-0000-4000-8000-000000000001');
BEGIN;
CREATE FUNCTION pg_temp.assert_santa_schedule_locked(goal_id uuid, phase text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  change text;
BEGIN
  FOREACH change IN ARRAY ARRAY[
    'start_date = start_date + 1',
    'maturity_date = maturity_date + 1',
    'contribution_frequency = ''weekly''',
    'metadata = jsonb_set(metadata, ''{santaSavingsTargetPercent}'', ''100'')',
    'metadata = metadata - ''santaSavingsTargetPercent'''
  ] LOOP
    BEGIN
      EXECUTE format('UPDATE public.customer_savings_goals SET %s WHERE id = $1', change) USING goal_id;
      RAISE EXCEPTION 'Expected the Santa schedule guard to block % while %', change, phase;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'SANTA_SCHEDULE_LOCKED' THEN RAISE; END IF;
    END;
  END LOOP;
END;
$$;
DO $$
DECLARE
  m uuid := '10000000-0000-4000-8000-000000000001';
  p uuid := '40000000-0000-4000-8000-000000000001';
  a uuid := '20000000-0000-4000-8000-000000000002';
  b uuid := '20000000-0000-4000-8000-000000000003';
  variant uuid := '60000000-0000-4000-8000-000000000001';
  hidden_variant uuid := '60000000-0000-4000-8000-000000000002';
  owner_a text := '30000000-0000-4000-8000-000000000002';
  owner_b text := '30000000-0000-4000-8000-000000000003';
  opens_on date := (now() AT TIME ZONE 'Africa/Lagos')::date + 2;
  opening_at timestamptz := (opens_on + time '12:00') AT TIME ZONE 'Africa/Lagos';
  deadline date := ((now() + interval '3 days' - interval '1 second') AT TIME ZONE 'Africa/Lagos')::date;
  cutoff timestamptz;
  comparison_letter text := 'Dear Santa, a < b and 1<2. Thank you <3';
  comparison_deed text := 'I helped when funding was < the amount needed.';
  first uuid;
  second uuid;
  regular uuid;
  debit uuid := '80000000-0000-4000-8000-000000000003';
  contribution uuid := '90000000-0000-4000-8000-000000000003';
  result jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', owner_a, true);
  IF NOT EXISTS (SELECT 1 FROM public.santa_savings_campaigns
     WHERE merchant_id=m AND opens_at='2026-12-06 23:00+00' AND closes_at='2026-12-25 23:00+00')
  THEN RAISE EXCEPTION 'Incorrect Lagos dates'; END IF;
  result := public.get_santa_savings_campaign(m);
  IF (result->>'opensAt')::timestamptz IS DISTINCT FROM timestamptz '2026-12-06 23:00+00'
    OR (result->>'opensOn')::date IS DISTINCT FROM date '2026-12-07'
  THEN RAISE EXCEPTION 'Expected the standard midnight Lagos opening'; END IF;
  IF (result->>'closesAt')::timestamptz IS DISTINCT FROM timestamptz '2026-12-25 23:00+00'
    OR (result->>'deadline')::date IS DISTINCT FROM date '2026-12-25'
  THEN RAISE EXCEPTION 'Expected the standard midnight cutoff and inclusive Lagos date'; END IF;
  IF has_table_privilege('authenticated', 'public.santa_savings_entries', 'SELECT')
    OR has_table_privilege('authenticated', 'public.santa_savings_entries', 'UPDATE')
  THEN RAISE EXCEPTION 'Customer can bypass the campaign RPCs'; END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname='public'
    AND tablename IN ('santa_savings_campaigns','santa_savings_entries')
    AND permissive='RESTRICTIVE' AND cmd='ALL'
    AND roles @> ARRAY['anon'::name,'authenticated'::name] AND qual='false' AND with_check='false') <> 2
  THEN RAISE EXCEPTION 'Both Santa tables need an explicit restrictive customer policy'; END IF;
  DELETE FROM public.santa_savings_campaigns WHERE merchant_id=m;
  BEGIN
    INSERT INTO public.customer_savings_goals
      (merchant_id,customer_id,product_id,target_amount,contribution_frequency,start_date,maturity_date,source_mode,metadata)
    VALUES(m,a,p,778750,'daily',(now() AT TIME ZONE 'Africa/Lagos')::date,deadline,'manual','{"santaSavingsTargetPercent":80}');
    RAISE EXCEPTION 'Expected enrollment to be unavailable without a campaign';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_SAVINGS_UNAVAILABLE' THEN RAISE; END IF;
  END;
  INSERT INTO public.santa_savings_campaigns(merchant_id) VALUES(m);
  cutoff := ((opens_on + 1) + time '12:00') AT TIME ZONE 'Africa/Lagos';
  UPDATE public.santa_savings_campaigns SET opens_at=opening_at,
    closes_at=cutoff WHERE merchant_id=m;
  result := public.get_santa_savings_campaign(m);
  IF result->>'phase' <> 'upcoming' THEN
    RAISE EXCEPTION 'Expected upcoming campaign';
  END IF;
  IF (result->>'opensAt')::timestamptz IS DISTINCT FROM opening_at
    OR (result->>'opensOn')::date IS DISTINCT FROM opens_on THEN
    RAISE EXCEPTION 'Expected the exact noon opening and its Lagos date';
  END IF;
  IF (result->>'closesAt')::timestamptz IS DISTINCT FROM cutoff
    OR (result->>'deadline')::date IS DISTINCT FROM (opens_on + 1)
  THEN RAISE EXCEPTION 'Expected the shortened noon cutoff and its Lagos date'; END IF;
  UPDATE public.merchants SET is_published=false WHERE id=m;
  IF public.get_santa_savings_campaign(m) IS DISTINCT FROM '{"phase":"disabled","plan":null}'::jsonb THEN
    RAISE EXCEPTION 'Campaign discovery revealed an unpublished storefront';
  END IF;
  UPDATE public.merchants SET is_published=true WHERE id=m;
  BEGIN
    INSERT INTO public.customer_savings_goals
      (merchant_id,customer_id,product_id,target_amount,contribution_frequency,start_date,maturity_date,source_mode,metadata)
    VALUES(m,a,p,778750,'daily',(now() AT TIME ZONE 'Africa/Lagos')::date,deadline,'manual','{"santaSavingsTargetPercent":80}');
    RAISE EXCEPTION 'Expected enrollment to be closed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_CAMPAIGN_CLOSED' THEN RAISE; END IF;
  END;
  cutoff := clock_timestamp();
  IF cutoff <= now() THEN RAISE EXCEPTION 'Expected wall clock to advance past transaction start'; END IF;
  opening_at := now() - interval '1 day';
  UPDATE public.santa_savings_campaigns SET opens_at=opening_at, closes_at=cutoff WHERE merchant_id=m;
  result := public.get_santa_savings_campaign(m);
  IF result->>'phase' IS DISTINCT FROM 'closed' THEN
    RAISE EXCEPTION 'Campaign phase used the transaction start after the campaign closed';
  END IF;
  IF (result->>'opensAt')::timestamptz IS DISTINCT FROM opening_at THEN
    RAISE EXCEPTION 'A closed campaign must retain its exact opening time';
  END IF;
  BEGIN
    INSERT INTO public.customer_savings_goals
      (merchant_id,customer_id,product_id,target_amount,contribution_frequency,start_date,maturity_date,source_mode,metadata)
    VALUES(m,a,p,778750,'daily',(now() AT TIME ZONE 'Africa/Lagos')::date,
      ((cutoff - interval '1 second') AT TIME ZONE 'Africa/Lagos')::date,'manual','{"santaSavingsTargetPercent":80}');
    RAISE EXCEPTION 'Enrollment used the transaction start after the campaign closed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_CAMPAIGN_CLOSED' THEN RAISE; END IF;
  END;
  UPDATE public.santa_savings_campaigns SET closes_at=now()+interval '3 days' WHERE merchant_id=m;
  UPDATE public.merchants SET is_published=false WHERE id=m;
  BEGIN
    PERFORM public.create_customer_savings_goal(
      a,m,p,NULL,'Synthetic iPhone','{}',778750,0,62300,'daily','08:00',
      (now() AT TIME ZONE 'Africa/Lagos')::date,deadline,'manual',NULL,now(),now(),NULL,NULL,0,
      '{"santaSavingsTargetPercent":80}','','test-unpublished','test-unpublished'
    );
    RAISE EXCEPTION 'An unpublished storefront must reject Santa enrollment';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_SAVINGS_UNAVAILABLE' THEN RAISE; END IF;
  END;
  UPDATE public.merchants SET is_published=true WHERE id=m;
  INSERT INTO public.product_variants (id,merchant_id,product_id,is_inventory_anchor,price_override)
    VALUES (hidden_variant,m,p,true,90000);
  BEGIN
    PERFORM public.create_customer_savings_goal(
      a,m,p,hidden_variant,'Synthetic iPhone','{}',90000,0,10000,'daily','08:00',(now() AT TIME ZONE 'Africa/Lagos')::date,deadline,
      'manual',NULL,now(),now(),NULL,NULL,0,'{"santaSavingsTargetPercent":80}','','test-hidden-variant','test-hidden-variant'
    );
    RAISE EXCEPTION 'Expected a hidden variant to be rejected';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_PRICE_CHANGED' THEN RAISE; END IF;
  END;
  SELECT goal_id INTO first FROM public.create_customer_savings_goal(
    a,m,p,NULL,'Synthetic iPhone','{}',778750,0,62300,'daily','08:00',(now() AT TIME ZONE 'Africa/Lagos')::date,deadline,
    'manual',NULL,now(),now(),NULL,NULL,0,'{"santaSavingsTargetPercent":80}','','test-a','test-a'
  );
  IF first IS NULL THEN RAISE EXCEPTION 'No existing goal RPC result'; END IF;
  PERFORM pg_temp.assert_santa_schedule_locked(first, 'open');
  UPDATE public.customer_savings_goals SET metadata=metadata || '{"testNote":"ordinary update"}' WHERE id=first;
  IF (SELECT metadata FROM public.customer_savings_goals WHERE id=first)
    IS DISTINCT FROM '{"santaSavingsTargetPercent":80,"testNote":"ordinary update"}'::jsonb
  THEN RAISE EXCEPTION 'Unrelated metadata on a Santa goal must remain editable'; END IF;
  INSERT INTO public.customer_savings_goals
    (merchant_id,customer_id,product_id,target_amount,contribution_frequency,start_date,maturity_date,source_mode)
  VALUES(m,a,p,778750,'daily',deadline-1,deadline,'manual') RETURNING id INTO regular;
  UPDATE public.customer_savings_goals SET maturity_date=deadline+1,contribution_frequency='weekly'
    WHERE id=regular;
  IF NOT EXISTS (SELECT 1 FROM public.customer_savings_goals WHERE id=regular
    AND maturity_date=deadline+1 AND contribution_frequency='weekly')
  THEN RAISE EXCEPTION 'Regular goals must retain their ordinary schedule updates'; END IF;
  BEGIN
    UPDATE public.customer_savings_goals SET target_amount=800000 WHERE id=first;
    RAISE EXCEPTION 'Expected the Santa device to be locked during the campaign';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'santa_savings_device_not_swappable' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.create_customer_savings_goal(
      a,m,p,NULL,'Synthetic iPhone','{}',778750,0,62300,'daily','08:00',(now() AT TIME ZONE 'Africa/Lagos')::date,deadline,
      'manual',NULL,now(),now(),NULL,NULL,0,'{"santaSavingsTargetPercent":80}','','test-duplicate-a','test-duplicate-a'
    );
    RAISE EXCEPTION 'Expected the second Santa goal to be rejected';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_PLAN_EXISTS' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,'My wish','I volunteered.');
    RAISE EXCEPTION 'Expected an unsaved plan to be rejected';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_TARGET_NOT_REACHED' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claim.sub', owner_b, true);
  IF public.get_santa_savings_campaign(m)->>'plan' IS NOT NULL THEN RAISE EXCEPTION 'Cross-customer disclosure'; END IF;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,'My wish','I volunteered.');
    RAISE EXCEPTION 'Expected no cross-customer submission';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_GOAL_REQUIRED' THEN RAISE; END IF;
  END;

  INSERT INTO public.product_variants (id,merchant_id,product_id,attributes,price_override)
    VALUES (variant,m,p,'{"storage":"256 GB","color":"Blue"}',778750.01);
  BEGIN
    PERFORM public.create_customer_savings_goal(
      b,m,p,NULL,'Synthetic iPhone','{}',778750,0,62300,'daily','08:00',
      (now() AT TIME ZONE 'Africa/Lagos')::date,deadline,'manual',NULL,now(),now(),NULL,NULL,0,
      '{"santaSavingsTargetPercent":90}','','test-missing-variant','test-missing-variant'
    );
    RAISE EXCEPTION 'Expected the public variant to be required';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_VARIANT_REQUIRED' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.create_customer_savings_goal(
      b,m,p,variant,'Synthetic iPhone','{}',778750.01,0,62300,'daily','08:00',
      (now() AT TIME ZONE 'Africa/Lagos')::date,deadline,'auto_debit',
      '50000000-0000-4000-8000-000000000003',now(),now(),now(),NULL,0,
      '{"santaSavingsTargetPercent":90}','','test-b','test-b'
    );
    RAISE EXCEPTION 'Expected unenabled Santa auto debit to be blocked';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_SAVINGS_UNAVAILABLE' THEN RAISE; END IF;
  END;
  UPDATE public.santa_savings_campaigns SET auto_debit_enabled=true WHERE merchant_id=m;
  SELECT goal_id INTO second FROM public.create_customer_savings_goal(
    b,m,p,variant,'Synthetic iPhone','{}',778750.01,0,62300,'daily','08:00',(now() AT TIME ZONE 'Africa/Lagos')::date,deadline,
    'auto_debit','50000000-0000-4000-8000-000000000003',now(),now(),now(),NULL,0,'{"santaSavingsTargetPercent":90}','','test-b','test-b'
  );
  IF NOT EXISTS (SELECT 1 FROM public.customer_savings_goals WHERE id=second
    AND source_mode='auto_debit' AND contribution_frequency='daily' AND preferred_debit_time='08:00'
    AND saved_payment_method_id='50000000-0000-4000-8000-000000000003')
  THEN RAISE EXCEPTION 'Scheduled card consent was not retained'; END IF;
  cutoff := clock_timestamp() + interval '17 minutes';
  UPDATE public.santa_savings_campaigns SET closes_at=cutoff WHERE merchant_id=m;
  SET LOCAL ROLE service_role;
  IF public.get_santa_savings_auto_debit_cutoff(second,m) IS DISTINCT FROM cutoff
    OR public.get_santa_savings_auto_debit_cutoff(first,m) IS NOT NULL
    OR public.get_santa_savings_auto_debit_cutoff(regular,m) IS NOT NULL
    OR public.get_santa_savings_auto_debit_cutoff(second,'10000000-0000-4000-8000-000000000099') IS NOT NULL
  THEN RAISE EXCEPTION 'The worker must receive the exact live cutoff for only the enrolled auto-debit goal'; END IF;
  RESET ROLE;
  UPDATE public.santa_savings_campaigns SET closes_at=clock_timestamp() WHERE merchant_id=m;
  IF public.get_santa_savings_auto_debit_cutoff(second,m) IS NOT NULL THEN
    RAISE EXCEPTION 'A shortened same-day cutoff must stop debit before the original maturity date';
  END IF;
  UPDATE public.santa_savings_campaigns SET opens_at=now()+interval '1 day', closes_at=now()+interval '3 days' WHERE merchant_id=m;
  IF public.get_santa_savings_auto_debit_cutoff(second,m) IS NOT NULL THEN
    RAISE EXCEPTION 'An upcoming campaign must reject automatic debits';
  END IF;
  UPDATE public.santa_savings_campaigns SET opens_at=now()-interval '1 day', auto_debit_enabled=false WHERE merchant_id=m;
  IF public.get_santa_savings_auto_debit_cutoff(second,m) IS NOT NULL THEN
    RAISE EXCEPTION 'Turning off campaign auto-debit must stop existing goals';
  END IF;
  IF (public.get_santa_savings_campaign(m)->>'autoDebitEnabled')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Turning off campaign auto-debit must hide the option';
  END IF;
  UPDATE public.santa_savings_campaigns SET auto_debit_enabled=true WHERE merchant_id=m;
  UPDATE public.merchants SET is_published=false WHERE id=m;
  IF public.get_santa_savings_auto_debit_cutoff(second,m) IS NOT NULL THEN
    RAISE EXCEPTION 'An unpublished merchant must reject automatic debits';
  END IF;
  UPDATE public.merchants SET is_published=true WHERE id=m;
  UPDATE public.merchant_feature_settings SET customer_device_savings_auto_debit_enabled=false WHERE merchant_id=m;
  IF public.get_santa_savings_auto_debit_cutoff(second,m) IS NOT NULL THEN
    RAISE EXCEPTION 'Turning off merchant auto-debit must stop existing goals';
  END IF;
  result := public.get_santa_savings_campaign(m);
  IF result->>'phase' IS DISTINCT FROM 'open'
    OR (result->>'autoDebitEnabled')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Turning off merchant auto-debit must leave the campaign open for manual savings only';
  END IF;
  UPDATE public.merchant_feature_settings SET customer_device_savings_auto_debit_enabled=true,
    customer_device_savings_enabled=false WHERE merchant_id=m;
  IF public.get_santa_savings_auto_debit_cutoff(second,m) IS NOT NULL THEN
    RAISE EXCEPTION 'Turning off merchant savings must stop existing Santa debits';
  END IF;
  UPDATE public.merchant_feature_settings SET customer_device_savings_enabled=true WHERE merchant_id=m;
  UPDATE public.customer_savings_goals SET status='paused' WHERE id=second;
  IF public.get_santa_savings_auto_debit_cutoff(second,m) IS NOT NULL THEN
    RAISE EXCEPTION 'Pausing the enrolled goal must stop automatic debits';
  END IF;
  UPDATE public.customer_savings_goals SET status='active' WHERE id=second;
  IF NOT has_function_privilege('service_role', 'public.get_santa_savings_auto_debit_cutoff(uuid,uuid)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.get_santa_savings_auto_debit_cutoff(uuid,uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.get_santa_savings_auto_debit_cutoff(uuid,uuid)', 'EXECUTE')
    OR has_table_privilege('service_role', 'public.santa_savings_campaigns', 'SELECT')
  THEN RAISE EXCEPTION 'The Santa debit cutoff must be available only via the exact worker RPC'; END IF;
  IF public.get_santa_savings_campaign(m)->'plan'->>'device'
    IS DISTINCT FROM 'iPhone 15 QA · Color: Blue, Storage: 256 GB'
  THEN RAISE EXCEPTION 'The public variant description was not retained'; END IF;
  PERFORM set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000099', true);
  result := public.get_santa_savings_campaign(m);
  IF result->>'phase' IS DISTINCT FROM 'open' OR result->'plan' IS DISTINCT FROM 'null'::jsonb
    OR (result->>'autoDebitEnabled')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'A first-time shopper should see the public campaign without any other shopper plan';
  END IF;
  UPDATE public.merchant_feature_settings SET customer_device_savings_enabled=false WHERE merchant_id=m;
  IF public.get_santa_savings_campaign(m) IS DISTINCT FROM '{"phase":"disabled","plan":null}'::jsonb THEN
    RAISE EXCEPTION 'Turning off merchant savings must hide enrollment from a first-time shopper';
  END IF;
  DELETE FROM public.merchant_feature_settings WHERE merchant_id=m;
  IF public.get_santa_savings_campaign(m) IS DISTINCT FROM '{"phase":"disabled","plan":null}'::jsonb THEN
    RAISE EXCEPTION 'Missing merchant savings settings must hide enrollment from a first-time shopper';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', owner_b, true);
  SET LOCAL ROLE authenticated;
  result := public.get_santa_savings_campaign(m);
  IF result->>'phase' IS DISTINCT FROM 'open' OR (result->'plan'->>'goalId')::uuid IS DISTINCT FROM second
    OR (result->>'autoDebitEnabled')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Missing merchant settings must preserve the owned plan while disabling auto-debit';
  END IF;
  RESET ROLE;
  INSERT INTO public.merchant_feature_settings VALUES (m,true,true);
  UPDATE public.customer_savings_goals SET current_amount=700875.00 WHERE id=second;
  result := public.get_santa_savings_campaign(m)->'plan';
  IF (result->>'target')::numeric IS DISTINCT FROM 700875.01
    OR (result->>'canWrite')::boolean IS DISTINCT FROM false
  THEN RAISE EXCEPTION 'Letter should stay locked below the displayed kobo target: %',result; END IF;
  IF jsonb_typeof(result->'devicePrice') IS DISTINCT FROM 'number'
    OR jsonb_typeof(result->'saved') IS DISTINCT FROM 'number'
    OR jsonb_typeof(result->'target') IS DISTINCT FROM 'number'
  THEN RAISE EXCEPTION 'Campaign money fields must be JSON numbers'; END IF;
  UPDATE public.customer_savings_goals SET current_amount=700875.01 WHERE id=second;
  IF (public.get_santa_savings_campaign(m)->'plan'->>'canWrite')::boolean
    IS DISTINCT FROM true
  THEN RAISE EXCEPTION 'Letter should unlock at the displayed kobo target'; END IF;
  -- Simulate the worker's pending contribution and a wallet already credited
  -- by a synthetic provider response. The actual allocation RPC must move the
  -- whole daily contribution into this goal and tolerate webhook replay.
  UPDATE public.customer_savings_goals SET current_amount=677512.51 WHERE id=second;
  INSERT INTO public.customer_wallets (merchant_id,customer_id,available_balance) VALUES (m,b,62300);
  INSERT INTO public.customer_savings_contributions (
    id,goal_id,merchant_id,customer_id,transaction_id,amount,source_type,status,idempotency_key,metadata
  ) VALUES (
    contribution,second,m,b,debit,62300,'paystack_authorization','processing','synthetic-paystack-debit',
    jsonb_build_object('request_fingerprint', jsonb_build_object(
      'goalId',second,'customerId',b,'merchantId',m,'amount',62300,'sourceType','paystack_authorization','sourceId',debit
    ))
  );
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM public.allocate_customer_savings_contribution(second,b,m,62300,'paystack_authorization',debit,'synthetic-paystack-debit');
  PERFORM public.allocate_customer_savings_contribution(second,b,m,62300,'paystack_authorization',debit,'synthetic-paystack-debit');
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  IF (SELECT available_balance FROM public.customer_wallets WHERE merchant_id=m AND customer_id=b) <> 0
    OR (SELECT count(*) FROM public.customer_wallet_transactions WHERE customer_id=b) <> 1
  THEN RAISE EXCEPTION 'Scheduled contribution did not allocate exactly once'; END IF;
  UPDATE public.merchants SET is_published=false WHERE id=m;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,'My 95% wish');
    RAISE EXCEPTION 'An unpublished storefront must reject new Santa letters';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_CAMPAIGN_CLOSED' THEN RAISE; END IF;
  END;
  UPDATE public.merchants SET is_published=true WHERE id=m;
  UPDATE public.merchant_feature_settings SET customer_device_savings_enabled=false WHERE merchant_id=m;
  SET LOCAL ROLE authenticated;
  result := public.get_santa_savings_campaign(m);
  IF result->>'phase' IS DISTINCT FROM 'open' OR (result->'plan'->>'canWrite')::boolean IS DISTINCT FROM true
    OR (result->>'autoDebitEnabled')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Turning off enrollment must preserve an existing eligible letter';
  END IF;
  result := public.submit_santa_savings_letter(m,'My 95% wish');
  IF result->>'decision' IS DISTINCT FROM 'approved' OR (result->>'verifiedAmount')::numeric IS DISTINCT FROM 739812.51 THEN
    RAISE EXCEPTION '95%% approval failed: %',result;
  END IF;
  result := public.get_santa_savings_campaign(m)->'plan';
  IF result->>'decision' IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'Turning off enrollment must preserve the existing verdict';
  END IF;
  IF jsonb_typeof(result->'verifiedAmount') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'The verified amount must be a JSON number';
  END IF;
  RESET ROLE;
  UPDATE public.merchant_feature_settings SET customer_device_savings_enabled=true WHERE merchant_id=m;
  UPDATE public.merchants SET is_published=false WHERE id=m;
  result := public.submit_santa_savings_letter(m,'My 95% wish');
  IF result->>'decision' IS DISTINCT FROM 'approved'
    OR result->>'alreadySubmitted' IS DISTINCT FROM 'true'
  THEN RAISE EXCEPTION 'Unpublishing must preserve a customer replay of the same Santa letter'; END IF;
  UPDATE public.merchants SET is_published=true WHERE id=m;

  PERFORM set_config('request.jwt.claim.sub', owner_a, true);
  INSERT INTO public.customer_wallets (merchant_id,customer_id,available_balance) VALUES (m,a,623000);
  PERFORM public.allocate_customer_savings_contribution(first,a,m,623000,'wallet',NULL,'synthetic-wallet-debit');
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,'<b>My wish</b>','I volunteered.');
    RAISE EXCEPTION 'Expected direct RPC markup to be rejected';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_INVALID_LETTER' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,'My wish','<strong>I helped</strong>');
    RAISE EXCEPTION 'Expected markup in a direct RPC good deed to be rejected';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_INVALID_LETTER' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,'Dear Santa < svg>','I volunteered.');
    RAISE EXCEPTION 'Expected a spaced tag-like token in a letter to be rejected';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_INVALID_LETTER' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,'My wish',E'<\nstrong>I helped');
    RAISE EXCEPTION 'Expected a multiline tag-like token in a good deed to be rejected';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_INVALID_LETTER' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,E'\t\n','I volunteered.');
    RAISE EXCEPTION 'Expected a nonblank letter';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_INVALID_LETTER' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,'My wish',E'\t\n');
    RAISE EXCEPTION 'Expected a good deed prompt';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_GOOD_DEED_REQUIRED' THEN RAISE; END IF;
  END;
  result := public.submit_santa_savings_letter(m,comparison_letter,comparison_deed);
  IF result->>'decision' IS DISTINCT FROM 'review' OR (result->>'verifiedAmount')::numeric IS DISTINCT FROM 623000 THEN
    RAISE EXCEPTION '80%% review failed: %',result;
  END IF;
  UPDATE public.customer_savings_goals SET current_amount=778750 WHERE id=first;
  result := public.submit_santa_savings_letter(m,comparison_letter,comparison_deed);
  IF result->>'decision' IS DISTINCT FROM 'review'
    OR result->>'alreadySubmitted' IS DISTINCT FROM 'true'
    OR NOT EXISTS (SELECT 1 FROM public.santa_savings_entries
      WHERE goal_id=first AND letter=comparison_letter AND good_deed=comparison_deed) THEN
    RAISE EXCEPTION 'Replay must return the original verdict without changing the letter: %', result;
  END IF;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,'Different letter');
    RAISE EXCEPTION 'Expected a changed letter to be rejected after a decision';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_LETTER_ALREADY_SUBMITTED' THEN RAISE; END IF;
  END;
  UPDATE public.customer_savings_goals SET status='cancelled' WHERE id=first;
  BEGIN
    PERFORM public.create_customer_savings_goal(
      a,m,p,variant,'Synthetic iPhone','{}',778750.01,0,62300,'daily','08:00',
      (now() AT TIME ZONE 'Africa/Lagos')::date,deadline,'manual',NULL,now(),now(),NULL,NULL,0,
      '{"santaSavingsTargetPercent":80}','','test-cancelled-reentry','test-cancelled-reentry'
    );
    RAISE EXCEPTION 'A cancelled plan must retain its only Santa campaign entry';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_PLAN_EXISTS' THEN RAISE; END IF;
  END;
  result := public.get_santa_savings_campaign(m)->'plan';
  IF (result->>'goalId')::uuid IS DISTINCT FROM first
    OR result->>'decision' IS DISTINCT FROM 'review'
    OR result->>'goalStatus' IS DISTINCT FROM 'cancelled'
  THEN RAISE EXCEPTION 'Cancelling a goal must preserve the verdict and show the cancelled status'; END IF;
  UPDATE public.customer_savings_goals SET status='spent' WHERE id=first;
  IF public.get_santa_savings_campaign(m)->'plan'->>'goalStatus' IS DISTINCT FROM 'spent'
  THEN RAISE EXCEPTION 'Spent goals must remain visible as spent in the campaign response'; END IF;
  IF (SELECT count(*) FROM public.santa_savings_entries WHERE decision IS NOT NULL AND chatwoot_conversation_id IS NULL) <> 2 THEN
    RAISE EXCEPTION 'Expected both staff follow-ups queued';
  END IF;
  UPDATE public.santa_savings_campaigns SET opens_at=now()-interval '2 days',closes_at=now()-interval '1 day' WHERE merchant_id=m;
  IF public.get_santa_savings_campaign(m)->>'phase' <> 'closed' THEN
    RAISE EXCEPTION 'Expected closed campaign';
  END IF;
  PERFORM pg_temp.assert_santa_schedule_locked(second, 'closed');
  UPDATE public.customer_savings_goals SET target_amount=800000 WHERE id=first;
  IF (SELECT target_amount FROM public.customer_savings_goals WHERE id=first) IS DISTINCT FROM 800000 THEN
    RAISE EXCEPTION 'An expired campaign must allow ordinary device changes';
  END IF;
  -- Test the defensive guard in the disposable fixture even without the schema constraint.
  ALTER TABLE public.santa_savings_campaigns ALTER COLUMN closes_at DROP NOT NULL;
  UPDATE public.santa_savings_campaigns SET closes_at=NULL WHERE merchant_id=m;
  BEGIN
    UPDATE public.customer_savings_goals SET target_amount=800001 WHERE id=first;
    RAISE EXCEPTION 'A missing campaign close must block device changes';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'santa_savings_device_not_swappable' THEN RAISE; END IF;
  END;
  UPDATE public.santa_savings_campaigns SET closes_at=now()-interval '1 day' WHERE merchant_id=m;
  ALTER TABLE public.santa_savings_campaigns ALTER COLUMN closes_at SET NOT NULL;
END;
$$;
DO $$
DECLARE
  lookup regprocedure := to_regprocedure('public.find_unbound_santa_savings_case(uuid[])');
BEGIN
  IF lookup IS NULL THEN RAISE EXCEPTION 'Santa staff binding lookup RPC is missing'; END IF;
  IF has_function_privilege('anon', lookup, 'EXECUTE')
    OR has_function_privilege('authenticated', lookup, 'EXECUTE')
    OR NOT has_function_privilege('service_role', lookup, 'EXECUTE')
    OR (SELECT prosecdef FROM pg_proc WHERE oid=lookup)
  THEN RAISE EXCEPTION 'Santa staff binding lookup must use caller privileges and be service-role only'; END IF;

  IF has_table_privilege('service_role', 'public.santa_savings_entries', 'SELECT')
    OR EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='santa_savings_entries'
        AND has_column_privilege('service_role', 'public.santa_savings_entries', column_name, 'SELECT')
          <> (column_name = ANY(ARRAY[
            'goal_id','merchant_id','customer_id','device_name','device_price','letter','good_deed',
            'verified_amount','decision','chatwoot_attempted_at','chatwoot_checked_at',
            'chatwoot_conversation_id','chatwoot_quarantined_at'
          ]))
    )
  THEN RAISE EXCEPTION 'Service role must read exactly the Santa staff queue columns'; END IF;
  IF has_column_privilege('service_role', 'public.santa_savings_entries', 'letter', 'UPDATE')
    OR NOT has_column_privilege('service_role', 'public.santa_savings_entries', 'chatwoot_checked_at', 'UPDATE')
  THEN RAISE EXCEPTION 'Santa staff queue must update markers only'; END IF;
END $$;
SET LOCAL ROLE service_role;
DO $$
DECLARE
  m uuid := '10000000-0000-4000-8000-000000000001';
  other_merchant uuid := '10000000-0000-4000-8000-000000000002';
BEGIN
  IF public.find_unbound_santa_savings_case(ARRAY[]::uuid[]) IS DISTINCT FROM m
    OR public.find_unbound_santa_savings_case(ARRAY[other_merchant]) IS DISTINCT FROM m
    OR public.find_unbound_santa_savings_case(ARRAY[other_merchant,m]) IS NOT NULL
  THEN RAISE EXCEPTION 'The binding lookup must return only pending unbound merchants'; END IF;

  UPDATE public.santa_savings_entries SET chatwoot_conversation_id=7
    WHERE merchant_id=m AND decision='approved';
  UPDATE public.santa_savings_entries SET chatwoot_quarantined_at=clock_timestamp()
    WHERE merchant_id=m AND decision='review';
  IF public.find_unbound_santa_savings_case(ARRAY[]::uuid[]) IS NOT NULL
  THEN RAISE EXCEPTION 'Delivered and quarantined cases must be excluded from the binding lookup'; END IF;
END $$;
RESET ROLE;
SAVEPOINT santa_aging;
\i :santa_aging_checks
ROLLBACK TO SAVEPOINT santa_aging;
RELEASE SAVEPOINT santa_aging;
SAVEPOINT santa_reconciliation;
\i :santa_reconciliation_checks
ROLLBACK TO SAVEPOINT santa_reconciliation;
RELEASE SAVEPOINT santa_reconciliation;
\i :santa_unsent_checks
DELETE FROM public.customers WHERE id='20000000-0000-4000-8000-000000000002';
DELETE FROM public.merchants WHERE id='10000000-0000-4000-8000-000000000001';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.santa_savings_entries) THEN
    RAISE EXCEPTION 'Deleting accounts must not leave Santa letters behind';
  END IF;
END $$;
ROLLBACK;
SQL

printf 'Santa Savings SQL contract passed.\n'
