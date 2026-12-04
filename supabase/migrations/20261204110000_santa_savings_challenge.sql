-- The campaign is disabled until a merchant is explicitly enrolled by operations.
CREATE TABLE public.santa_savings_campaigns (
  merchant_id uuid PRIMARY KEY REFERENCES public.merchants(id) ON DELETE CASCADE,
  opens_at timestamptz NOT NULL DEFAULT '2026-12-07 00:00 Africa/Lagos',
  closes_at timestamptz NOT NULL DEFAULT '2026-12-26 00:00 Africa/Lagos',
  auto_debit_enabled boolean NOT NULL DEFAULT false,
  CHECK (closes_at > opens_at)
);

CREATE TABLE public.santa_savings_entries (
  goal_id uuid PRIMARY KEY REFERENCES public.customer_savings_goals(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL REFERENCES public.santa_savings_campaigns(merchant_id),
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  product_id uuid NOT NULL,
  variant_id uuid,
  device_name text NOT NULL,
  device_price numeric(12,2) NOT NULL CHECK (device_price > 0),
  target_percent smallint NOT NULL CHECK (target_percent IN (70, 75, 80, 85, 90, 95, 100)),
  letter text,
  good_deed text,
  decision text CHECK (decision IN ('approved', 'review')),
  verified_amount numeric(12,2),
  submitted_at timestamptz,
  chatwoot_conversation_id bigint,
  chatwoot_attempted_at timestamptz,
  chatwoot_checked_at timestamptz,
  chatwoot_quarantined_at timestamptz,
  -- A customer keeps one entry and its verdict for this campaign, including
  -- after cancelling or spending the associated savings plan.
  UNIQUE (merchant_id, customer_id),
  CHECK ((decision IS NULL) = (submitted_at IS NULL))
);
CREATE INDEX santa_savings_entries_customer_idx ON public.santa_savings_entries(customer_id);
CREATE INDEX santa_savings_entries_pending_idx ON public.santa_savings_entries(chatwoot_checked_at NULLS FIRST)
  WHERE decision IS NOT NULL AND chatwoot_conversation_id IS NULL AND chatwoot_quarantined_at IS NULL;

ALTER TABLE public.santa_savings_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.santa_savings_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY santa_savings_campaigns_deny_direct_access ON public.santa_savings_campaigns
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY santa_savings_entries_deny_direct_access ON public.santa_savings_entries
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
REVOKE ALL ON public.santa_savings_campaigns, public.santa_savings_entries
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT (
  goal_id, merchant_id, customer_id, device_name, device_price, letter, good_deed,
  verified_amount, decision, chatwoot_attempted_at, chatwoot_checked_at,
  chatwoot_conversation_id, chatwoot_quarantined_at
) ON public.santa_savings_entries TO service_role;
GRANT UPDATE (chatwoot_conversation_id, chatwoot_attempted_at, chatwoot_checked_at, chatwoot_quarantined_at)
  ON public.santa_savings_entries TO service_role;

-- The savings worker can check the live cutoff without reading campaign rows.
CREATE FUNCTION public.get_santa_savings_auto_debit_cutoff(p_goal_id uuid, p_merchant_id uuid)
RETURNS timestamptz
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path TO '' AS $$
  WITH observed AS MATERIALIZED (SELECT clock_timestamp() AS observed_at)
  SELECT campaign.closes_at
  FROM public.santa_savings_entries AS entry
  JOIN public.santa_savings_campaigns AS campaign ON campaign.merchant_id = entry.merchant_id
  JOIN public.merchants AS merchant ON merchant.id = entry.merchant_id
  JOIN public.merchant_feature_settings AS settings ON settings.merchant_id = entry.merchant_id
  JOIN public.customer_savings_goals AS goal
    ON goal.id = entry.goal_id AND goal.merchant_id = entry.merchant_id AND goal.customer_id = entry.customer_id
  CROSS JOIN observed
  WHERE entry.goal_id = p_goal_id AND entry.merchant_id = p_merchant_id
    AND campaign.auto_debit_enabled IS TRUE AND merchant.is_published IS TRUE
    AND settings.customer_device_savings_enabled IS TRUE
    AND settings.customer_device_savings_auto_debit_enabled IS TRUE
    AND goal.status = 'active' AND goal.source_mode = 'auto_debit'
    AND goal.start_date <= (observed.observed_at AT TIME ZONE 'Africa/Lagos')::date
    AND observed.observed_at >= campaign.opens_at AND observed.observed_at < campaign.closes_at;
$$;
REVOKE ALL ON FUNCTION public.get_santa_savings_auto_debit_cutoff(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_santa_savings_auto_debit_cutoff(uuid, uuid) TO service_role;

CREATE FUNCTION public.find_unbound_santa_savings_case(p_configured_merchant_ids uuid[])
RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO '' AS $$
  SELECT e.merchant_id
  FROM public.santa_savings_entries e
  WHERE e.decision IS NOT NULL
    AND e.chatwoot_conversation_id IS NULL
    AND e.chatwoot_quarantined_at IS NULL
    AND e.merchant_id <> ALL (p_configured_merchant_ids)
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.find_unbound_santa_savings_case(uuid[])
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.find_unbound_santa_savings_case(uuid[]) TO service_role;

-- The existing goal RPC owns consent, saved-card binding, initial contributions
-- and idempotency. Enrollment is part of its INSERT transaction.
CREATE FUNCTION public.register_santa_savings_goal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  v_campaign public.santa_savings_campaigns%ROWTYPE;
  v_enrolled_at timestamptz;
  v_percent text := NEW.metadata ->> 'santaSavingsTargetPercent';
  v_price numeric;
  v_name text;
  v_variant_id uuid;
  v_variant_price numeric;
  v_variant_attributes jsonb;
  v_variant_sku text;
  v_variant_label text;
BEGIN
  IF v_percent IS NULL THEN RETURN NEW; END IF;
  IF v_percent NOT IN ('70', '75', '80', '85', '90', '95', '100') THEN
    RAISE EXCEPTION 'SANTA_INVALID_TARGET';
  END IF;
  -- Never trust a savings-goal snapshot supplied to the existing public RPC.
  IF NOT EXISTS (
    SELECT 1 FROM public.customers c
    WHERE c.id = NEW.customer_id AND c.merchant_id = NEW.merchant_id AND c.user_id = auth.uid()
  ) THEN RAISE EXCEPTION 'SANTA_CUSTOMER_REQUIRED' USING ERRCODE = '42501'; END IF;
  SELECT campaign.* INTO v_campaign
    FROM public.santa_savings_campaigns AS campaign
    JOIN public.merchants AS merchant ON merchant.id = campaign.merchant_id
    WHERE campaign.merchant_id = NEW.merchant_id AND merchant.is_published IS TRUE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SANTA_SAVINGS_UNAVAILABLE'; END IF;
  -- A transaction can have started before the campaign cutoff.
  v_enrolled_at := clock_timestamp();
  IF v_enrolled_at < v_campaign.opens_at OR v_enrolled_at >= v_campaign.closes_at THEN
    RAISE EXCEPTION 'SANTA_CAMPAIGN_CLOSED';
  END IF;
  IF NEW.source_mode = 'auto_debit' AND NOT v_campaign.auto_debit_enabled THEN
    RAISE EXCEPTION 'SANTA_SAVINGS_UNAVAILABLE';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.merchant_feature_settings s
    WHERE s.merchant_id = NEW.merchant_id AND s.customer_device_savings_enabled IS TRUE
      AND (NEW.source_mode <> 'auto_debit' OR s.customer_device_savings_auto_debit_enabled IS TRUE)
  ) THEN RAISE EXCEPTION 'SANTA_SAVINGS_UNAVAILABLE'; END IF;
  IF NEW.maturity_date <> ((v_campaign.closes_at - interval '1 second') AT TIME ZONE 'Africa/Lagos')::date
    OR NEW.start_date < (v_enrolled_at AT TIME ZONE 'Africa/Lagos')::date
    OR NEW.start_date > NEW.maturity_date OR NEW.contribution_frequency <> 'daily'
  THEN RAISE EXCEPTION 'SANTA_INVALID_SCHEDULE'; END IF;

  SELECT p.price, p.name INTO v_price, v_name
    FROM public.products p
    WHERE p.id = NEW.product_id AND p.merchant_id = NEW.merchant_id AND p.status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'SANTA_PRICE_CHANGED'; END IF;

  SELECT v.id, v.price_override, v.attributes, v.sku
    INTO v_variant_id, v_variant_price, v_variant_attributes, v_variant_sku
    FROM public.get_storefront_product_variants(ARRAY[NEW.product_id]) v
    JOIN public.product_variants pv ON pv.id = v.id AND pv.product_id = NEW.product_id
      AND pv.merchant_id = NEW.merchant_id
    WHERE (NEW.variant_id IS NULL OR v.id = NEW.variant_id)
      AND pv.is_inventory_anchor IS NOT TRUE
    LIMIT 1;
  IF NEW.variant_id IS NULL AND v_variant_id IS NOT NULL THEN
    RAISE EXCEPTION 'SANTA_VARIANT_REQUIRED';
  END IF;
  IF NEW.variant_id IS DISTINCT FROM v_variant_id THEN
    RAISE EXCEPTION 'SANTA_PRICE_CHANGED';
  END IF;
  v_price := COALESCE(v_variant_price, v_price);
  IF v_price IS NULL OR NEW.target_amount IS DISTINCT FROM v_price THEN
    RAISE EXCEPTION 'SANTA_PRICE_CHANGED';
  END IF;
  IF v_variant_id IS NOT NULL THEN
    IF jsonb_typeof(v_variant_attributes) = 'object' THEN
      SELECT string_agg(format('%s: %s', initcap(replace(a.key, '_', ' ')), btrim(a.value #>> '{}')), ', ' ORDER BY a.key)
        INTO v_variant_label FROM jsonb_each(v_variant_attributes) a
        WHERE jsonb_typeof(a.value) IN ('string', 'number') AND btrim(a.value #>> '{}') <> '';
    END IF;
    v_name := format('%s · %s', v_name, COALESCE(v_variant_label, NULLIF(btrim(v_variant_sku), ''), v_variant_id::text));
  END IF;

  INSERT INTO public.santa_savings_entries (
    goal_id, merchant_id, customer_id, product_id, variant_id, device_name, device_price, target_percent
  ) VALUES (
    NEW.id, NEW.merchant_id, NEW.customer_id, NEW.product_id, NEW.variant_id, v_name, v_price, v_percent::smallint
  )
  ON CONFLICT (merchant_id, customer_id) DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'SANTA_PLAN_EXISTS'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.register_santa_savings_goal() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER register_santa_savings_goal
  AFTER INSERT ON public.customer_savings_goals
  FOR EACH ROW WHEN (NEW.metadata ? 'santaSavingsTargetPercent')
  EXECUTE FUNCTION public.register_santa_savings_goal();

CREATE FUNCTION public.guard_santa_savings_goal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  v_closes_at timestamptz;
BEGIN
  SELECT c.closes_at INTO v_closes_at
  FROM public.santa_savings_entries e
  LEFT JOIN public.santa_savings_campaigns c ON c.merchant_id = e.merchant_id
  WHERE e.goal_id = OLD.id AND e.merchant_id = OLD.merchant_id;
  IF NOT FOUND THEN RETURN NEW; END IF;

  -- The schedule and marker stay locked even after the campaign closes.
  IF NEW.start_date IS DISTINCT FROM OLD.start_date
    OR NEW.maturity_date IS DISTINCT FROM OLD.maturity_date
    OR NEW.contribution_frequency IS DISTINCT FROM OLD.contribution_frequency
    OR (NEW.metadata -> 'santaSavingsTargetPercent') IS DISTINCT FROM (OLD.metadata -> 'santaSavingsTargetPercent')
  THEN
    RAISE EXCEPTION 'SANTA_SCHEDULE_LOCKED';
  END IF;
  -- The campaign window only controls when the device can be swapped.
  IF v_closes_at IS NULL OR clock_timestamp() < v_closes_at
  THEN
    RAISE EXCEPTION 'santa_savings_device_not_swappable';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_santa_savings_goal() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_santa_savings_goal
  BEFORE UPDATE OF product_id, variant_id, target_amount, start_date, maturity_date, contribution_frequency, metadata
  ON public.customer_savings_goals
  FOR EACH ROW WHEN (
    NEW.product_id IS DISTINCT FROM OLD.product_id OR NEW.variant_id IS DISTINCT FROM OLD.variant_id
    OR NEW.target_amount IS DISTINCT FROM OLD.target_amount
    OR NEW.start_date IS DISTINCT FROM OLD.start_date OR NEW.maturity_date IS DISTINCT FROM OLD.maturity_date
    OR NEW.contribution_frequency IS DISTINCT FROM OLD.contribution_frequency
    OR (NEW.metadata -> 'santaSavingsTargetPercent') IS DISTINCT FROM (OLD.metadata -> 'santaSavingsTargetPercent')
  )
  EXECUTE FUNCTION public.guard_santa_savings_goal();

CREATE FUNCTION public.get_santa_savings_campaign(p_merchant_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  v_campaign public.santa_savings_campaigns%ROWTYPE;
  v_observed_at timestamptz;
  v_phase text;
  v_plan jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required' USING ERRCODE = '42501'; END IF;
  -- First-time shoppers can discover a published campaign before they have a
  -- customer record. Plan details below still require the caller's own record.
  SELECT campaign.* INTO v_campaign
    FROM public.santa_savings_campaigns AS campaign
    JOIN public.merchants AS merchant ON merchant.id = campaign.merchant_id
    WHERE campaign.merchant_id = p_merchant_id AND merchant.is_published IS TRUE;
  IF NOT FOUND THEN RETURN jsonb_build_object('phase', 'disabled', 'plan', NULL); END IF;
  v_observed_at := clock_timestamp();
  v_phase := CASE WHEN v_observed_at < v_campaign.opens_at THEN 'upcoming'
    WHEN v_observed_at >= v_campaign.closes_at THEN 'closed' ELSE 'open' END;

  -- The entry retains the original device for the letter after the campaign.
  -- Once closed, the plan can report the saved verdict but canWrite stays false
  -- even if the customer's regular savings goal later changes devices.
  SELECT jsonb_build_object(
      'goalId', e.goal_id, 'device', e.device_name, 'devicePrice', e.device_price,
      'targetPercent', e.target_percent, 'saved', g.current_amount,
      'target', ceil(e.device_price * e.target_percent) / 100,
      'goalStatus', g.status,
      'canWrite', v_phase = 'open' AND e.decision IS NULL
        AND g.status IN ('active', 'paused', 'completed')
        AND g.product_id = e.product_id AND g.variant_id IS NOT DISTINCT FROM e.variant_id
        AND g.target_amount = e.device_price AND g.current_amount >= ceil(e.device_price * e.target_percent) / 100,
      'requiresGoodDeed', g.current_amount < ceil(e.device_price * 95) / 100,
      'decision', e.decision, 'verifiedAmount', e.verified_amount
    ) INTO v_plan
    FROM public.santa_savings_entries e
    JOIN public.customers c ON c.id = e.customer_id AND c.merchant_id = e.merchant_id
    JOIN public.customer_savings_goals g
      ON g.id = e.goal_id AND g.customer_id = e.customer_id AND g.merchant_id = e.merchant_id
    WHERE e.merchant_id = p_merchant_id AND c.user_id = auth.uid();

  RETURN jsonb_build_object('phase', v_phase, 'plan', v_plan,
    'autoDebitEnabled', v_campaign.auto_debit_enabled,
    'opensOn', (v_campaign.opens_at AT TIME ZONE 'Africa/Lagos')::date,
    'deadline', ((v_campaign.closes_at - interval '1 second') AT TIME ZONE 'Africa/Lagos')::date,
    'today', (v_observed_at AT TIME ZONE 'Africa/Lagos')::date);
END;
$$;

CREATE FUNCTION public.submit_santa_savings_letter(p_merchant_id uuid, p_letter text, p_good_deed text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  v_entry public.santa_savings_entries%ROWTYPE;
  v_goal public.customer_savings_goals%ROWTYPE;
  v_goal_id uuid;
  v_decided_at timestamptz;
  v_decision text;
  v_markup_pattern CONSTANT text :=
    '<[[:space:]]*/?[[:alpha:]][[:alnum:]_:-]*([[:space:]][^>]*)?/?>|<!(--|[[:alpha:]][^>]*>)|<[?][^>]*[?]>';
  v_letter text := regexp_replace(p_letter, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  v_good_deed text := NULLIF(regexp_replace(p_good_deed, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required' USING ERRCODE = '42501'; END IF;
  IF v_letter IS NULL OR char_length(v_letter) NOT BETWEEN 1 AND 1500
    OR char_length(v_good_deed) > 1000
    -- Match complete tag-like <...> tokens and markup openers. The SQL contract
    -- covers plain text such as a < b, 1<2, and <3.
    OR v_letter ~ v_markup_pattern
    OR v_good_deed ~ v_markup_pattern
  THEN RAISE EXCEPTION 'SANTA_INVALID_LETTER'; END IF;
  SELECT e.goal_id INTO v_goal_id FROM public.santa_savings_entries e
    JOIN public.customers c ON c.id = e.customer_id AND c.merchant_id = e.merchant_id
    WHERE e.merchant_id = p_merchant_id AND c.user_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'SANTA_GOAL_REQUIRED'; END IF;
  -- Match the lock order of a cascading goal deletion.
  SELECT * INTO v_goal FROM public.customer_savings_goals
    WHERE id = v_goal_id AND merchant_id = p_merchant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SANTA_GOAL_CHANGED'; END IF;
  SELECT e.* INTO v_entry FROM public.santa_savings_entries e
    JOIN public.customers c ON c.id = e.customer_id AND c.merchant_id = e.merchant_id
    WHERE e.goal_id = v_goal_id AND e.merchant_id = p_merchant_id AND c.user_id = auth.uid()
    FOR UPDATE OF e;
  IF NOT FOUND THEN RAISE EXCEPTION 'SANTA_GOAL_REQUIRED'; END IF;
  IF v_entry.decision IS NOT NULL THEN
    IF v_letter IS DISTINCT FROM v_entry.letter
      OR v_good_deed IS DISTINCT FROM v_entry.good_deed
    THEN RAISE EXCEPTION 'SANTA_LETTER_ALREADY_SUBMITTED'; END IF;
    RETURN jsonb_build_object('decision', v_entry.decision,
      'verifiedAmount', v_entry.verified_amount, 'alreadySubmitted', true);
  END IF;
  v_decided_at := clock_timestamp();
  IF NOT EXISTS (
    SELECT 1
    FROM public.santa_savings_campaigns AS campaign
    JOIN public.merchants AS merchant ON merchant.id = campaign.merchant_id
    WHERE campaign.merchant_id = p_merchant_id AND merchant.is_published IS TRUE
      AND v_decided_at >= campaign.opens_at AND v_decided_at < campaign.closes_at
  ) THEN RAISE EXCEPTION 'SANTA_CAMPAIGN_CLOSED'; END IF;
  IF v_goal.customer_id IS DISTINCT FROM v_entry.customer_id
    OR v_goal.status NOT IN ('active', 'paused', 'completed')
    OR v_goal.product_id IS DISTINCT FROM v_entry.product_id
    OR v_goal.variant_id IS DISTINCT FROM v_entry.variant_id
    OR v_goal.target_amount IS DISTINCT FROM v_entry.device_price
  THEN RAISE EXCEPTION 'SANTA_GOAL_CHANGED'; END IF;
  IF v_goal.current_amount < ceil(v_entry.device_price * v_entry.target_percent) / 100 THEN
    RAISE EXCEPTION 'SANTA_TARGET_NOT_REACHED';
  END IF;
  v_decision := CASE WHEN v_goal.current_amount >= ceil(v_entry.device_price * 95) / 100 THEN 'approved' ELSE 'review' END;
  IF v_decision = 'review' AND v_good_deed IS NULL THEN
    RAISE EXCEPTION 'SANTA_GOOD_DEED_REQUIRED';
  END IF;
  UPDATE public.santa_savings_entries
    SET letter = v_letter, good_deed = v_good_deed, decision = v_decision,
      verified_amount = v_goal.current_amount, submitted_at = v_decided_at
    WHERE goal_id = v_entry.goal_id;
  RETURN jsonb_build_object('decision', v_decision, 'verifiedAmount', v_goal.current_amount);
END;
$$;

REVOKE ALL ON FUNCTION public.get_santa_savings_campaign(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.submit_santa_savings_letter(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_santa_savings_campaign(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_santa_savings_letter(uuid, text, text) TO authenticated;
