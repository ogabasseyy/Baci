-- Include the exact opening time alongside the Lagos opening date used by plans.
CREATE OR REPLACE FUNCTION public.get_santa_savings_campaign(p_merchant_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  v_campaign record;
  v_observed_at timestamptz;
  v_phase text;
  v_plan jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required' USING ERRCODE = '42501'; END IF;
  -- A first-time shopper can discover an enabled campaign without a customer
  -- record. Only the caller's own plan can keep a disabled enrollment visible.
  SELECT campaign.opens_at, campaign.closes_at,
    settings.customer_device_savings_enabled IS TRUE AS enrollment_enabled,
    campaign.auto_debit_enabled AND settings.customer_device_savings_auto_debit_enabled IS TRUE AS auto_debit_enabled
  INTO v_campaign
  FROM public.santa_savings_campaigns AS campaign
  JOIN public.merchants AS merchant ON merchant.id = campaign.merchant_id
  LEFT JOIN public.merchant_feature_settings AS settings ON settings.merchant_id = campaign.merchant_id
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
  IF v_plan IS NULL AND NOT v_campaign.enrollment_enabled THEN
    RETURN jsonb_build_object('phase', 'disabled', 'plan', NULL);
  END IF;

  RETURN jsonb_build_object('phase', v_phase, 'plan', v_plan,
    'autoDebitEnabled', v_campaign.enrollment_enabled AND v_campaign.auto_debit_enabled,
    'opensOn', (v_campaign.opens_at AT TIME ZONE 'Africa/Lagos')::date,
    'opensAt', v_campaign.opens_at,
    'deadline', ((v_campaign.closes_at - interval '1 second') AT TIME ZONE 'Africa/Lagos')::date,
    'closesAt', v_campaign.closes_at,
    'today', (v_observed_at AT TIME ZONE 'Africa/Lagos')::date);
END;
$$;
