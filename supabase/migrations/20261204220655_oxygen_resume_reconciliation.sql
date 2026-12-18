-- Return one customer-owned continuation and a derived action flag.
-- Provider diagnostics and order/customer details stay behind the SQL boundary.
CREATE OR REPLACE FUNCTION public.oxygen_home_resume(p_merchant_id uuid, p_environment text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH candidate AS (
    SELECT w.id, w.order_id, w.stage
    FROM public.oxygen_workflows w
    JOIN public.customers c
      ON c.id = w.customer_id AND c.merchant_id = w.merchant_id
    JOIN public.orders o
      ON o.id = w.order_id AND o.customer_id = w.customer_id
      AND o.merchant_id = w.merchant_id
    LEFT JOIN oxygen_private.provider_states s ON s.workflow_id = w.id
    WHERE c.user_id = (SELECT auth.uid())
      AND w.merchant_id = p_merchant_id
      AND w.environment = p_environment
      AND w.stage IN (
        'application_required', 'kyc_required', 'eligibility_required',
        'plan_required', 'booked', 'approval_required', 'payment_required',
        'ready_for_activation', 'reconciliation_required'
      )
      AND o.payment_method = 'oxygen'
      AND o.payment_status IN ('unpaid', 'pending')
      AND o.cancelled_at IS NULL
      AND COALESCE(o.shipping_status::text, '') NOT IN (
        'cancelled', 'canceled', 'returned', 'refunded', 'delivered', 'completed'
      )
      AND NOT (
        COALESCE(s.state->>'eligibilityStatus', '') = 'completed'
        AND COALESCE(s.state->>'eligible', '') = 'false'
      )
    ORDER BY w.created_at DESC, w.id DESC
    LIMIT 1
  )
  SELECT jsonb_build_object(
    'orderId', candidate.order_id,
    'needsBankLink', COALESCE(candidate.stage = 'eligibility_required' AND latest.link_sent, false)
  )
  FROM candidate
  LEFT JOIN LATERAL (
    -- Match the same normalized provider signal as provider.ts. Other wording
    -- leaves the generic resume action available without claiming email was sent.
    SELECT d.diagnostic->>'httpStatus' = '400'
      AND d.diagnostic->>'operation' = 'eligibility'
      AND d.diagnostic->>'outcome' = 'rejected'
      AND regexp_replace(
        lower(btrim(regexp_replace(d.diagnostic->>'providerMessage', '[[:space:]]+', ' ', 'g'))),
        '[.!?]+$', ''
      ) = 'we have sent the account linking details to link your account to your email'
      AS link_sent
    FROM oxygen_private.commands cmd
    LEFT JOIN oxygen_private.attempt_diagnostics d
      ON d.command_id = cmd.id AND d.workflow_id = candidate.id AND d.expires_at > now()
    WHERE cmd.workflow_id = candidate.id
      AND cmd.command->>'action' = 'refresh_eligibility'
      AND cmd.completed_at IS NOT NULL
      AND candidate.stage = 'eligibility_required'
    ORDER BY cmd.completed_at DESC, cmd.id DESC
    LIMIT 1
  ) latest ON true;
$$;

REVOKE ALL ON FUNCTION public.oxygen_home_resume(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.oxygen_home_resume(uuid, text) TO authenticated;
