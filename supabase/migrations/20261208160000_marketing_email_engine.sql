-- Multi-tenant marketing email engine tables for isolated AWS SES tenants,
-- campaigns, and per-recipient delivery/reputation tracking.

CREATE TABLE IF NOT EXISTS public.email_tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid UNIQUE REFERENCES public.merchants(id) ON DELETE CASCADE,
  external_tenant_key text UNIQUE,
  aws_tenant_name text NOT NULL UNIQUE,
  aws_configuration_set text,
  sending_domain text,
  from_email text,
  from_name text,
  reply_to_email text,
  verification_status text NOT NULL DEFAULT 'pending' CHECK (
    verification_status IN ('pending', 'verified', 'failed')
  ),
  dkim_tokens jsonb NOT NULL DEFAULT '[]'::jsonb,
  reputation_status text NOT NULL DEFAULT 'healthy' CHECK (
    reputation_status IN ('healthy', 'warning', 'paused')
  ),
  reputation_pause_reason text,
  plan_contact_limit integer NOT NULL DEFAULT 2500 CHECK (plan_contact_limit > 0),
  monthly_send_limit integer NOT NULL DEFAULT 25000 CHECK (monthly_send_limit > 0),
  daily_warmup_limit integer NOT NULL DEFAULT 200 CHECK (daily_warmup_limit > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_tenants_merchant_id
  ON public.email_tenants (merchant_id);

ALTER TABLE public.email_tenants ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Merchants can view own email tenant"
  ON public.email_tenants;
CREATE POLICY "Merchants can view own email tenant"
  ON public.email_tenants
  FOR SELECT
  TO authenticated
  USING (
    merchant_id IN (
      SELECT id FROM public.merchants WHERE user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.staff_members sm
      WHERE sm.merchant_id = email_tenants.merchant_id
        AND sm.user_id = auth.uid()
        AND sm.status = 'active'
        AND (
          COALESCE(
            (sm.permissions->'marketing'->>'view')::boolean,
            (sm.permissions->'marketing'->>'edit')::boolean,
            sm.role::text IN ('admin', 'manager', 'marketing')
          )
        )
    )
  );

DROP POLICY IF EXISTS "Merchants can insert own email tenant"
  ON public.email_tenants;
CREATE POLICY "Merchants can insert own email tenant"
  ON public.email_tenants
  FOR INSERT
  TO authenticated
  WITH CHECK (
    merchant_id IN (
      SELECT id FROM public.merchants WHERE user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.staff_members sm
      WHERE sm.merchant_id = email_tenants.merchant_id
        AND sm.user_id = auth.uid()
        AND sm.status = 'active'
        AND COALESCE(
          (sm.permissions->'marketing'->>'edit')::boolean,
          sm.role::text IN ('admin', 'manager', 'marketing')
        )
    )
  );

DROP POLICY IF EXISTS "Merchants can update own email tenant"
  ON public.email_tenants;
CREATE POLICY "Merchants can update own email tenant"
  ON public.email_tenants
  FOR UPDATE
  TO authenticated
  USING (
    merchant_id IN (
      SELECT id FROM public.merchants WHERE user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.staff_members sm
      WHERE sm.merchant_id = email_tenants.merchant_id
        AND sm.user_id = auth.uid()
        AND sm.status = 'active'
        AND COALESCE(
          (sm.permissions->'marketing'->>'edit')::boolean,
          sm.role::text IN ('admin', 'manager', 'marketing')
        )
    )
  )
  WITH CHECK (
    merchant_id IN (
      SELECT id FROM public.merchants WHERE user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.staff_members sm
      WHERE sm.merchant_id = email_tenants.merchant_id
        AND sm.user_id = auth.uid()
        AND sm.status = 'active'
        AND COALESCE(
          (sm.permissions->'marketing'->>'edit')::boolean,
          sm.role::text IN ('admin', 'manager', 'marketing')
        )
    )
  );

DROP POLICY IF EXISTS "Service role full access to email tenants"
  ON public.email_tenants;
CREATE POLICY "Service role full access to email tenants"
  ON public.email_tenants
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.enforce_email_tenants_protected_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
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

DROP TRIGGER IF EXISTS trg_email_tenants_protected_columns
  ON public.email_tenants;
CREATE TRIGGER trg_email_tenants_protected_columns
  BEFORE INSERT OR UPDATE ON public.email_tenants
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_email_tenants_protected_columns();

CREATE TABLE IF NOT EXISTS public.email_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  tenant_id uuid REFERENCES public.email_tenants(id) ON DELETE SET NULL,
  name text NOT NULL,
  template_key text,
  subject text NOT NULL,
  preview_text text,
  html_body text NOT NULL,
  text_body text NOT NULL,
  segment text NOT NULL DEFAULT 'all_active' CHECK (
    segment IN (
      'all_active',
      'recent_buyers_2026',
      'santa_wishers',
      'santa_granted_unpurchased',
      'santa_denied_bnpl'
    )
  ),
  status text NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'scheduled', 'sending', 'sent', 'paused', 'failed')
  ),
  scheduled_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  total_recipients integer NOT NULL DEFAULT 0,
  sent_count integer NOT NULL DEFAULT 0,
  delivered_count integer NOT NULL DEFAULT 0,
  bounce_count integer NOT NULL DEFAULT 0,
  permanent_bounce_count integer NOT NULL DEFAULT 0,
  complaint_count integer NOT NULL DEFAULT 0,
  unsubscribe_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (merchant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_email_campaigns_merchant_created_at
  ON public.email_campaigns (merchant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_email_campaigns_tenant_id
  ON public.email_campaigns (tenant_id);

ALTER TABLE public.email_campaigns ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Merchants can view own email campaigns"
  ON public.email_campaigns;
CREATE POLICY "Merchants can view own email campaigns"
  ON public.email_campaigns
  FOR SELECT
  TO authenticated
  USING (
    merchant_id IN (
      SELECT id FROM public.merchants WHERE user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.staff_members sm
      WHERE sm.merchant_id = email_campaigns.merchant_id
        AND sm.user_id = auth.uid()
        AND sm.status = 'active'
        AND (
          COALESCE(
            (sm.permissions->'marketing'->>'view')::boolean,
            (sm.permissions->'marketing'->>'edit')::boolean,
            sm.role::text IN ('admin', 'manager', 'marketing')
          )
        )
    )
  );

DROP POLICY IF EXISTS "Merchants can insert own email campaigns"
  ON public.email_campaigns;
CREATE POLICY "Merchants can insert own email campaigns"
  ON public.email_campaigns
  FOR INSERT
  TO authenticated
  WITH CHECK (
    merchant_id IN (
      SELECT id FROM public.merchants WHERE user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.staff_members sm
      WHERE sm.merchant_id = email_campaigns.merchant_id
        AND sm.user_id = auth.uid()
        AND sm.status = 'active'
        AND COALESCE(
          (sm.permissions->'marketing'->>'edit')::boolean,
          sm.role::text IN ('admin', 'manager', 'marketing')
        )
    )
  );

DROP POLICY IF EXISTS "Merchants can update own email campaigns"
  ON public.email_campaigns;
CREATE POLICY "Merchants can update own email campaigns"
  ON public.email_campaigns
  FOR UPDATE
  TO authenticated
  USING (
    merchant_id IN (
      SELECT id FROM public.merchants WHERE user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.staff_members sm
      WHERE sm.merchant_id = email_campaigns.merchant_id
        AND sm.user_id = auth.uid()
        AND sm.status = 'active'
        AND COALESCE(
          (sm.permissions->'marketing'->>'edit')::boolean,
          sm.role::text IN ('admin', 'manager', 'marketing')
        )
    )
  )
  WITH CHECK (
    merchant_id IN (
      SELECT id FROM public.merchants WHERE user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.staff_members sm
      WHERE sm.merchant_id = email_campaigns.merchant_id
        AND sm.user_id = auth.uid()
        AND sm.status = 'active'
        AND COALESCE(
          (sm.permissions->'marketing'->>'edit')::boolean,
          sm.role::text IN ('admin', 'manager', 'marketing')
        )
    )
  );

DROP POLICY IF EXISTS "Service role full access to email campaigns"
  ON public.email_campaigns;
CREATE POLICY "Service role full access to email campaigns"
  ON public.email_campaigns
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.enforce_email_campaigns_protected_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.tenant_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.email_tenants AS et
    WHERE et.id = NEW.tenant_id
      AND et.merchant_id = NEW.merchant_id
  ) THEN
    RAISE EXCEPTION 'Campaign tenant_id must belong to the same merchant';
  END IF;

  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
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

DROP TRIGGER IF EXISTS trg_email_campaigns_protected_columns
  ON public.email_campaigns;
CREATE TRIGGER trg_email_campaigns_protected_columns
  BEFORE INSERT OR UPDATE ON public.email_campaigns
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_email_campaigns_protected_columns();

CREATE TABLE IF NOT EXISTS public.email_campaign_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES public.email_campaigns(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  recipient_email text NOT NULL,
  recipient_name text,
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN (
      'pending',
      'processing',
      'sent',
      'delivered',
      'bounced',
      'complained',
      'suppressed',
      'failed'
    )
  ),
  ses_message_id text,
  error_message text,
  sent_at timestamptz,
  delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (merchant_id, campaign_id)
    REFERENCES public.email_campaigns (merchant_id, id)
    ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_email_campaign_deliveries_campaign_email
  ON public.email_campaign_deliveries (campaign_id, recipient_email);

CREATE INDEX IF NOT EXISTS idx_email_campaign_deliveries_ses_message_id
  ON public.email_campaign_deliveries (ses_message_id)
  WHERE ses_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_email_campaign_deliveries_merchant_status
  ON public.email_campaign_deliveries (merchant_id, status);

CREATE INDEX IF NOT EXISTS idx_email_campaign_deliveries_campaign_status
  ON public.email_campaign_deliveries (campaign_id, status);

ALTER TABLE public.email_campaign_deliveries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Merchants can view own campaign deliveries"
  ON public.email_campaign_deliveries;
CREATE POLICY "Merchants can view own campaign deliveries"
  ON public.email_campaign_deliveries
  FOR SELECT
  TO authenticated
  USING (
    merchant_id IN (
      SELECT id FROM public.merchants WHERE user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.staff_members sm
      WHERE sm.merchant_id = email_campaign_deliveries.merchant_id
        AND sm.user_id = auth.uid()
        AND sm.status = 'active'
        AND (
          COALESCE(
            (sm.permissions->'marketing'->>'view')::boolean,
            (sm.permissions->'marketing'->>'edit')::boolean,
            sm.role::text IN ('admin', 'manager', 'marketing')
          )
        )
    )
  );

DROP POLICY IF EXISTS "Merchants can insert own campaign deliveries"
  ON public.email_campaign_deliveries;
DROP POLICY IF EXISTS "Merchants can update own campaign deliveries"
  ON public.email_campaign_deliveries;

DROP POLICY IF EXISTS "Service role full access to campaign deliveries"
  ON public.email_campaign_deliveries;
CREATE POLICY "Service role full access to campaign deliveries"
  ON public.email_campaign_deliveries
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- Created after email_campaign_deliveries exists so the subquery resolves on fresh replay.
DROP POLICY IF EXISTS "Merchants can delete own email campaigns"
  ON public.email_campaigns;
CREATE POLICY "Merchants can delete own email campaigns"
  ON public.email_campaigns
  FOR DELETE
  TO authenticated
  USING (
    status = 'draft'
    AND NOT EXISTS (
      SELECT 1
      FROM public.email_campaign_deliveries AS d
      WHERE d.campaign_id = email_campaigns.id
    )
    AND (
      merchant_id IN (
        SELECT id FROM public.merchants WHERE user_id = auth.uid()
      )
      OR EXISTS (
        SELECT 1 FROM public.staff_members sm
        WHERE sm.merchant_id = email_campaigns.merchant_id
          AND sm.user_id = auth.uid()
          AND sm.status = 'active'
          AND COALESCE(
            (sm.permissions->'marketing'->>'edit')::boolean,
            sm.role::text IN ('admin', 'manager', 'marketing')
          )
      )
    )
  );
