-- Isolate the VPS email worker from the project-wide service role. Each worker
-- uses an expiring PostgREST JWT for one merchant, using a public gateway key.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'email_marketing_worker') THEN
    CREATE ROLE email_marketing_worker NOLOGIN NOINHERIT NOBYPASSRLS;
  END IF;
END;
$$;

GRANT email_marketing_worker TO authenticator;
GRANT USAGE ON SCHEMA public TO email_marketing_worker;

CREATE FUNCTION public.email_worker_merchant()
RETURNS uuid
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  -- PostgREST sets the verified claims before assuming the worker role.
  SELECT CASE WHEN claims->>'role' = 'email_marketing_worker'
    THEN (claims->>'merchant_id')::uuid END
  FROM (SELECT nullif(current_setting('request.jwt.claims', true), '')::jsonb AS claims) jwt;
$$;
REVOKE ALL ON FUNCTION public.email_worker_merchant() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.email_worker_merchant() TO email_marketing_worker;

GRANT SELECT (id, business_name, slug, email, support_email, plan_tier, plan_expires_at, premium_features)
  ON public.merchants TO email_marketing_worker;
GRANT SELECT (merchant_id, domain, status, enabled)
  ON public.merchant_email_domains TO email_marketing_worker;
GRANT SELECT (id, merchant_id, domain, status, domain_type)
  ON public.domains TO email_marketing_worker;
GRANT SELECT (id, merchant_id, customer_email, customer_name, payment_status, created_at)
  ON public.orders TO email_marketing_worker;
GRANT SELECT (id, merchant_id, customer_email, interaction_type, order_id, created_at)
  ON public.santa_interactions TO email_marketing_worker;

-- The worker has column-level SELECT grants and only uses its own policies.
-- PUBLIC policies can otherwise require columns it cannot read or OR away its checks.
ALTER POLICY "Merchants can view own subscribers" ON public.newsletter_subscribers TO anon, authenticated;
ALTER POLICY "Public can subscribe" ON public.newsletter_subscribers TO anon, authenticated;
ALTER POLICY "Unified update access for subscribers" ON public.newsletter_subscribers TO anon, authenticated;
ALTER POLICY "Merchants can view their santa interactions" ON public.santa_interactions TO anon, authenticated;
ALTER POLICY domains_select_policy ON public.domains TO anon, authenticated;
ALTER POLICY merchant_email_domains_owner_select ON public.merchant_email_domains TO authenticated;
ALTER POLICY orders_select_policy ON public.orders TO anon, authenticated;

CREATE POLICY email_worker_merchant_read ON public.merchants
  FOR SELECT TO email_marketing_worker USING (id = (SELECT public.email_worker_merchant()));
CREATE POLICY email_worker_domain_config_read ON public.merchant_email_domains
  FOR SELECT TO email_marketing_worker USING (merchant_id = (SELECT public.email_worker_merchant()));
CREATE POLICY email_worker_domain_read ON public.domains
  FOR SELECT TO email_marketing_worker USING (merchant_id = (SELECT public.email_worker_merchant()));
CREATE POLICY email_worker_paid_order_read ON public.orders
  FOR SELECT TO email_marketing_worker
  USING (merchant_id = (SELECT public.email_worker_merchant()) AND payment_status = 'paid');
CREATE POLICY email_worker_santa_read ON public.santa_interactions
  FOR SELECT TO email_marketing_worker USING (merchant_id = (SELECT public.email_worker_merchant()));

GRANT SELECT (id, merchant_id, aws_tenant_name, aws_configuration_set, sending_domain,
  from_email, from_name, reply_to_email, verification_status, reputation_status,
  reputation_pause_reason, plan_contact_limit, monthly_send_limit, daily_warmup_limit),
  INSERT (merchant_id, aws_tenant_name, sending_domain,
    from_email, from_name, reply_to_email, verification_status),
  UPDATE (reputation_status, reputation_pause_reason, updated_at)
  ON public.email_tenants TO email_marketing_worker;
GRANT SELECT (id, merchant_id, tenant_id, name, template_key, subject, preview_text,
  html_body, text_body, segment, status, total_recipients, sent_count, delivered_count,
  bounce_count, permanent_bounce_count, complaint_count, unsubscribe_count, created_at, scheduled_at, completed_at),
  UPDATE (tenant_id, status, total_recipients, sent_count, updated_at, completed_at)
  ON public.email_campaigns TO email_marketing_worker;
-- A durable marker distinguishes a crash before the provider call from a
-- request whose outcome is uncertain. Only the former may expire and retry.
ALTER TABLE public.email_campaign_deliveries
  ADD COLUMN send_started_at timestamptz,
  ADD COLUMN claim_token uuid;

GRANT SELECT (id, campaign_id, merchant_id, recipient_email, status, ses_message_id,
  sent_at, delivered_at, updated_at, send_started_at),
  UPDATE (status, ses_message_id, sent_at, error_message, updated_at, send_started_at)
  ON public.email_campaign_deliveries TO email_marketing_worker;

CREATE POLICY email_worker_tenant_read ON public.email_tenants
  FOR SELECT TO email_marketing_worker USING (merchant_id = (SELECT public.email_worker_merchant()));
CREATE POLICY email_worker_tenant_insert ON public.email_tenants
  FOR INSERT TO email_marketing_worker WITH CHECK (merchant_id = (SELECT public.email_worker_merchant()));
CREATE POLICY email_worker_tenant_pause ON public.email_tenants
  FOR UPDATE TO email_marketing_worker
  USING (merchant_id = (SELECT public.email_worker_merchant()))
  WITH CHECK (merchant_id = (SELECT public.email_worker_merchant()) AND reputation_status = 'paused');
CREATE POLICY email_worker_campaign_read ON public.email_campaigns
  FOR SELECT TO email_marketing_worker USING (merchant_id = (SELECT public.email_worker_merchant()));
CREATE POLICY email_worker_campaign_progress ON public.email_campaigns
  FOR UPDATE TO email_marketing_worker
  USING (merchant_id = (SELECT public.email_worker_merchant()) AND status IN ('scheduled', 'sending', 'paused', 'failed'))
  WITH CHECK (merchant_id = (SELECT public.email_worker_merchant()) AND status IN ('sending', 'sent', 'paused', 'failed'));
CREATE POLICY email_worker_delivery_read ON public.email_campaign_deliveries
  FOR SELECT TO email_marketing_worker USING (merchant_id = (SELECT public.email_worker_merchant()));
CREATE POLICY email_worker_delivery_update ON public.email_campaign_deliveries
  FOR UPDATE TO email_marketing_worker
  USING (merchant_id = (SELECT public.email_worker_merchant()))
  WITH CHECK (
    merchant_id = (SELECT public.email_worker_merchant()) AND EXISTS (
      SELECT 1 FROM public.email_campaigns c
      WHERE c.id = campaign_id AND c.merchant_id = email_campaign_deliveries.merchant_id
    )
  );

GRANT SELECT (email, merchant_id, status), INSERT (email, merchant_id, status, source, updated_at),
  UPDATE (status, unsubscribed_at, updated_at)
  ON public.newsletter_subscribers TO email_marketing_worker;
GRANT SELECT (id, merchant_id, email, reason),
  INSERT (merchant_id, email, reason, source, updated_at), UPDATE (reason, source, updated_at)
  ON public.email_suppressions TO email_marketing_worker;

CREATE POLICY email_worker_subscriber_read ON public.newsletter_subscribers
  FOR SELECT TO email_marketing_worker USING (merchant_id = (SELECT public.email_worker_merchant()));
CREATE POLICY email_worker_subscriber_import ON public.newsletter_subscribers
  FOR INSERT TO email_marketing_worker WITH CHECK (
    merchant_id = (SELECT public.email_worker_merchant()) AND source = 'import' AND status = 'subscribed'
  );
CREATE POLICY email_worker_subscriber_optout ON public.newsletter_subscribers
  FOR UPDATE TO email_marketing_worker
  USING (merchant_id = (SELECT public.email_worker_merchant()))
  WITH CHECK (merchant_id = (SELECT public.email_worker_merchant()) AND status = 'unsubscribed');

-- Global suppressions are readable only for existing recipients of this merchant.
CREATE POLICY email_worker_suppression_read ON public.email_suppressions
  FOR SELECT TO email_marketing_worker USING (
    merchant_id = (SELECT public.email_worker_merchant())
    OR (merchant_id IS NULL AND (
      EXISTS (SELECT 1 FROM public.newsletter_subscribers n WHERE lower(btrim(n.email)) = lower(email_suppressions.email))
      OR EXISTS (SELECT 1 FROM public.orders o WHERE lower(btrim(o.customer_email)) = lower(email_suppressions.email))
      OR EXISTS (SELECT 1 FROM public.santa_interactions s WHERE lower(btrim(s.customer_email)) = lower(email_suppressions.email))
    ))
  );
CREATE POLICY email_worker_suppression_insert ON public.email_suppressions
  FOR INSERT TO email_marketing_worker WITH CHECK (merchant_id = (SELECT public.email_worker_merchant()));
CREATE POLICY email_worker_suppression_update ON public.email_suppressions
  FOR UPDATE TO email_marketing_worker
  USING (merchant_id = (SELECT public.email_worker_merchant()))
  WITH CHECK (merchant_id = (SELECT public.email_worker_merchant()));

-- The importer may check a bounded batch of new addresses that do not yet
-- exist in the merchant's audience. The worker cannot select the global list.
CREATE FUNCTION public.email_worker_global_suppressions(p_emails text[])
RETURNS TABLE (email text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.email FROM public.email_suppressions s
  WHERE public.email_worker_merchant() IS NOT NULL
    AND cardinality(p_emails) BETWEEN 1 AND 200
    AND s.merchant_id IS NULL AND lower(s.email) = ANY (p_emails);
$$;
REVOKE ALL ON FUNCTION public.email_worker_global_suppressions(text[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.email_worker_global_suppressions(text[]) TO email_marketing_worker;

-- Column grants and RLS constrain direct worker writes before these triggers.
CREATE OR REPLACE FUNCTION public.enforce_email_tenants_protected_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  request_role text := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), claims->>'role');
  worker_merchant text := CASE WHEN claims->>'role' = 'email_marketing_worker'
    THEN lower(claims->>'merchant_id') END;
BEGIN
  IF current_user IN ('authenticated', 'email_marketing_worker') THEN
    IF TG_OP = 'INSERT' AND (
      NEW.merchant_id IS NULL
      OR NEW.aws_tenant_name IS DISTINCT FROM ('baci-' || NEW.merchant_id::text)
      OR NEW.aws_configuration_set IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'SES resources are assigned by the email service' USING ERRCODE = '42501';
    ELSIF TG_OP = 'UPDATE' AND (
      NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
      OR NEW.aws_tenant_name IS DISTINCT FROM OLD.aws_tenant_name
      OR NEW.aws_configuration_set IS DISTINCT FROM OLD.aws_configuration_set
    ) THEN
      RAISE EXCEPTION 'SES resources are assigned by the email service' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF current_user <> 'email_marketing_worker'
    AND request_role IS DISTINCT FROM 'service_role'
    -- The event RPC runs as its database owner after checking merchant scope.
    AND NOT (
      current_user IN ('postgres', 'supabase_admin')
      AND worker_merchant IS NOT DISTINCT FROM NEW.merchant_id::text
      AND worker_merchant IS NOT NULL
    )
  THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.reputation_status IS DISTINCT FROM 'healthy'
        OR NEW.reputation_pause_reason IS NOT NULL
        OR NEW.plan_contact_limit IS DISTINCT FROM 2500
        OR NEW.monthly_send_limit IS DISTINCT FROM 25000
        OR NEW.daily_warmup_limit IS DISTINCT FROM 200
      THEN
        RAISE EXCEPTION 'Protected email tenant safeguard columns can only be set by service_role';
      END IF;
    ELSIF TG_OP = 'UPDATE' THEN
      IF NEW.reputation_status IS DISTINCT FROM OLD.reputation_status
        OR NEW.reputation_pause_reason IS DISTINCT FROM OLD.reputation_pause_reason
        OR NEW.plan_contact_limit IS DISTINCT FROM OLD.plan_contact_limit
        OR NEW.monthly_send_limit IS DISTINCT FROM OLD.monthly_send_limit
        OR NEW.daily_warmup_limit IS DISTINCT FROM OLD.daily_warmup_limit
      THEN
        RAISE EXCEPTION 'Protected email tenant safeguard columns can only be modified by service_role';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_email_campaigns_protected_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  request_role text := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), claims->>'role');
  worker_merchant text := CASE WHEN claims->>'role' = 'email_marketing_worker'
    THEN lower(claims->>'merchant_id') END;
BEGIN
  IF NEW.tenant_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.email_tenants AS et
    WHERE et.id = NEW.tenant_id
      AND et.merchant_id = NEW.merchant_id
  ) THEN
    RAISE EXCEPTION 'Campaign tenant_id must belong to the same merchant';
  END IF;

  IF current_user <> 'email_marketing_worker'
    AND request_role IS DISTINCT FROM 'service_role'
    -- The event RPC runs as its database owner after checking merchant scope.
    AND NOT (
      current_user IN ('postgres', 'supabase_admin')
      AND worker_merchant IS NOT DISTINCT FROM NEW.merchant_id::text
      AND worker_merchant IS NOT NULL
    )
  THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.sent_count IS DISTINCT FROM 0
        OR NEW.delivered_count IS DISTINCT FROM 0
        OR NEW.bounce_count IS DISTINCT FROM 0
        OR NEW.permanent_bounce_count IS DISTINCT FROM 0
        OR NEW.complaint_count IS DISTINCT FROM 0
        OR NEW.unsubscribe_count IS DISTINCT FROM 0
        OR NEW.completed_at IS NOT NULL
      THEN
        RAISE EXCEPTION 'Protected email campaign counter columns can only be set by service_role';
      END IF;
    ELSIF TG_OP = 'UPDATE' THEN
      IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR (OLD.status IN ('sending', 'sent', 'paused', 'failed') AND NEW.status = 'draft')
        OR (OLD.tenant_id IS NOT NULL AND NEW.tenant_id IS DISTINCT FROM OLD.tenant_id)
        OR (OLD.status IN ('sending', 'sent', 'paused', 'failed') AND NEW.tenant_id IS DISTINCT FROM OLD.tenant_id)
        OR NEW.sent_count IS DISTINCT FROM OLD.sent_count
        OR NEW.delivered_count IS DISTINCT FROM OLD.delivered_count
        OR NEW.bounce_count IS DISTINCT FROM OLD.bounce_count
        OR NEW.permanent_bounce_count IS DISTINCT FROM OLD.permanent_bounce_count
        OR NEW.complaint_count IS DISTINCT FROM OLD.complaint_count
        OR NEW.unsubscribe_count IS DISTINCT FROM OLD.unsubscribe_count
        OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
      THEN
        RAISE EXCEPTION 'Protected email campaign columns can only be modified by service_role';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- Reuse the existing atomic transitions without granting their unrestricted
-- service-role entrypoints or overriding the verified JWT role.
CREATE FUNCTION public.email_worker_claim_delivery(
  p_campaign_id uuid, p_merchant_id uuid, p_recipient_email text, p_recipient_name text DEFAULT NULL
)
RETURNS TABLE (outcome text, claimed boolean, claim_token uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_outcome text;
  v_claimed boolean;
  v_claim_token uuid;
BEGIN
  IF p_merchant_id IS NULL OR p_merchant_id IS DISTINCT FROM public.email_worker_merchant()
    OR NOT EXISTS (
      SELECT 1 FROM public.email_campaigns c
      WHERE c.id = p_campaign_id AND c.merchant_id = p_merchant_id
        AND c.status IN ('scheduled', 'sending')
    )
  THEN
    RAISE EXCEPTION 'Email worker campaign is outside its active merchant scope' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.email_campaign_deliveries d
    WHERE d.campaign_id = p_campaign_id
      AND d.recipient_email = lower(btrim(p_recipient_email))
      AND d.status = 'processing' AND d.send_started_at IS NOT NULL
  ) THEN
    RETURN QUERY SELECT 'already_processed'::text, false, NULL::uuid;
    RETURN;
  END IF;
  SELECT c.outcome, c.claimed INTO v_outcome, v_claimed
  FROM public.claim_email_campaign_delivery_with_quota(
    p_campaign_id, p_merchant_id, p_recipient_email, p_recipient_name
  ) c;
  IF v_claimed THEN
    UPDATE public.email_campaign_deliveries d
    SET claim_token = gen_random_uuid()
    WHERE d.campaign_id = p_campaign_id AND d.merchant_id = p_merchant_id
      AND d.recipient_email = lower(btrim(p_recipient_email)) AND d.status = 'processing'
      AND d.send_started_at IS NULL
    RETURNING d.claim_token INTO v_claim_token;
    IF v_claim_token IS NULL THEN
      RETURN QUERY SELECT 'already_processed'::text, false, NULL::uuid;
      RETURN;
    END IF;
  END IF;
  RETURN QUERY SELECT v_outcome, v_claimed, v_claim_token;
END;
$$;

CREATE FUNCTION public.email_worker_record_delivery_event(
  p_event_type text, p_delivery_id uuid DEFAULT NULL,
  p_campaign_id uuid DEFAULT NULL, p_recipient_email text DEFAULT NULL
)
RETURNS TABLE (
  transitioned boolean, tenant_id uuid, sent_count integer, delivered_count integer,
  bounce_count integer, permanent_bounce_count integer, complaint_count integer,
  unsubscribe_count integer, tenant_paused boolean
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  worker_merchant uuid := public.email_worker_merchant();
BEGIN
  IF worker_merchant IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.email_campaign_deliveries d
    JOIN public.email_campaigns c ON c.id = d.campaign_id AND c.merchant_id = d.merchant_id
    WHERE d.merchant_id = worker_merchant AND (
      (p_event_type = 'unsubscribe' AND d.campaign_id = p_campaign_id
        AND lower(d.recipient_email) = lower(btrim(p_recipient_email)))
      OR (p_event_type <> 'unsubscribe' AND d.id = p_delivery_id)
    )
  ) THEN
    RETURN QUERY SELECT false, NULL::uuid, 0, 0, 0, 0, 0, 0, false;
    RETURN;
  END IF;
  RETURN QUERY SELECT * FROM public.record_email_campaign_delivery_event(
    p_event_type, p_delivery_id, p_campaign_id, p_recipient_email
  );
END;
$$;

REVOKE ALL ON FUNCTION public.email_worker_claim_delivery(uuid, uuid, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.email_worker_record_delivery_event(text, uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.email_worker_claim_delivery(uuid, uuid, text, text),
  public.email_worker_record_delivery_event(text, uuid, uuid, text) TO email_marketing_worker;

-- Run after the protected-column trigger while the campaign row is locked by
-- UPDATE. A late summary cannot roll back another worker's committed progress.
CREATE FUNCTION public.reconcile_email_campaign_summary()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user <> 'email_marketing_worker' AND coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role'
  ) IS DISTINCT FROM 'service_role' THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'sent' OR (
    OLD.status IN ('paused', 'failed') AND NEW.status IN ('sending', 'sent')
  ) THEN
    NEW.status := OLD.status;
    NEW.completed_at := OLD.completed_at;
  ELSIF NEW.status = 'sent' AND EXISTS (
    SELECT 1 FROM public.email_campaign_deliveries d
    WHERE d.campaign_id = OLD.id AND d.merchant_id = OLD.merchant_id
      AND (
        d.status = 'processing'
        OR (d.status IN ('pending', 'failed') AND NOT EXISTS (
          SELECT 1 FROM public.email_suppressions s
          WHERE s.email = d.recipient_email
            AND (s.merchant_id = d.merchant_id OR s.merchant_id IS NULL)
        ))
      )
  ) THEN
    NEW.status := 'sending';
    NEW.completed_at := OLD.completed_at;
  END IF;

  NEW.sent_count := GREATEST(OLD.sent_count, (
    SELECT count(*)::integer
    FROM public.email_campaign_deliveries d
    WHERE d.campaign_id = OLD.id AND d.merchant_id = OLD.merchant_id
      AND d.sent_at IS NOT NULL
  ));
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.reconcile_email_campaign_summary() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_email_campaigns_reconcile_summary
  BEFORE UPDATE OF sent_count ON public.email_campaigns
  FOR EACH ROW EXECUTE FUNCTION public.reconcile_email_campaign_summary();

-- The scoped suppression index already compares lowercase emails. Make the
-- stored value agree so lookup and conflict recovery use that same identity.
UPDATE public.email_suppressions SET email = lower(email) WHERE email <> lower(email);

CREATE FUNCTION public.normalize_email_suppression_address()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.email := lower(NEW.email);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.normalize_email_suppression_address() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_normalize_email_suppression_address
  BEFORE INSERT OR UPDATE OF email ON public.email_suppressions
  FOR EACH ROW EXECUTE FUNCTION public.normalize_email_suppression_address();
