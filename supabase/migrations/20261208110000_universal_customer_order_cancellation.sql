-- Universal customer order cancellation single source of truth + open Oxygen
-- duplicate checkout guard.
--
-- Customers can cancel ANY non-shipped order (regardless of payment method or
-- pre-cancellation payment status) through one shared SQL predicate:
-- private.order_customer_cancellable(p_order_id). Only shipped/terminal orders
-- and genuine in-flight financial / fulfillment concurrency locks block cancel.

CREATE OR REPLACE FUNCTION private.release_order_inventory_units_internal(
  p_merchant_id uuid,
  p_order_id uuid,
  p_target_status text DEFAULT 'available'
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_target_status text := COALESCE(p_target_status, 'available');
  v_unit record;
  v_count integer := 0;
  v_item record;
  v_units_json jsonb;
  v_fulfillment_data jsonb;
  v_reserved_count integer;
  v_total_items integer;
  v_total_qty integer;
  v_synced_product_ids uuid[] := ARRAY[]::uuid[];
  v_released_order_item_ids uuid[] := ARRAY[]::uuid[];
BEGIN
  IF v_target_status NOT IN ('available', 'returned') THEN
    RAISE EXCEPTION 'invalid_target_status' USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM public.orders
  WHERE id = p_order_id AND merchant_id = p_merchant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_target_status = 'available' THEN
    FOR v_unit IN
      SELECT vi.id, vi.variant_id, vi.order_item_id, vi.branch_id, pv.product_id
      FROM public.variant_inventory vi
      JOIN public.product_variants pv ON vi.variant_id = pv.id
      WHERE vi.order_id = p_order_id AND vi.merchant_id = p_merchant_id AND vi.status = 'reserved'
      ORDER BY pv.product_id, vi.variant_id, vi.id
      FOR UPDATE OF vi
    LOOP
      PERFORM private.record_variant_inventory_event(
        v_unit.id, p_merchant_id, v_unit.product_id, v_unit.variant_id, 'reservation_released',
        'reserved', 'available', p_order_id, v_unit.order_item_id, v_unit.branch_id, NULL, NULL,
        jsonb_build_object()
      );

      UPDATE public.variant_inventory
      SET status = 'available',
          order_id = NULL,
          order_item_id = NULL,
          reserved_at = NULL,
          reservation_expires_at = NULL,
          updated_at = now()
      WHERE id = v_unit.id;

      v_count := v_count + 1;
      IF v_unit.order_item_id IS NOT NULL AND array_position(v_released_order_item_ids, v_unit.order_item_id) IS NULL THEN
        v_released_order_item_ids := array_append(v_released_order_item_ids, v_unit.order_item_id);
      END IF;
    END LOOP;
  ELSE
    FOR v_unit IN
      SELECT vi.id, vi.variant_id, vi.order_item_id, vi.branch_id, pv.product_id
      FROM public.variant_inventory vi
      JOIN public.product_variants pv ON vi.variant_id = pv.id
      WHERE vi.order_id = p_order_id AND vi.merchant_id = p_merchant_id AND vi.status = 'reserved'
      ORDER BY pv.product_id, vi.variant_id, vi.id
      FOR UPDATE OF vi
    LOOP
      PERFORM private.record_variant_inventory_event(
        v_unit.id, p_merchant_id, v_unit.product_id, v_unit.variant_id, 'returned',
        'reserved', 'returned', p_order_id, v_unit.order_item_id, v_unit.branch_id, NULL, NULL,
        jsonb_build_object()
      );

      UPDATE public.variant_inventory
      SET status = 'returned',
          updated_at = now()
      WHERE id = v_unit.id;

      v_count := v_count + 1;
      IF v_unit.order_item_id IS NOT NULL AND array_position(v_released_order_item_ids, v_unit.order_item_id) IS NULL THEN
        v_released_order_item_ids := array_append(v_released_order_item_ids, v_unit.order_item_id);
      END IF;
    END LOOP;
  END IF;

  FOR v_item IN
    SELECT oi.id, oi.product_id, oi.quantity
    FROM public.order_items oi
    WHERE oi.order_id = p_order_id
    ORDER BY oi.product_id, oi.variant_id, oi.id
    FOR UPDATE
  LOOP
    IF array_position(v_released_order_item_ids, v_item.id) IS NULL THEN
      CONTINUE;
    END IF;

    SELECT jsonb_agg(
      jsonb_build_object(
        'inventoryUnitId', vi.id,
        'identifierType', vi.identifier_type,
        'identifierValue', vi.identifier_value
      )
    ) INTO v_units_json
    FROM public.variant_inventory vi
    WHERE vi.order_item_id = v_item.id;

    SELECT count(*)::integer INTO v_reserved_count
    FROM public.variant_inventory
    WHERE order_item_id = v_item.id AND status = 'reserved';

    v_fulfillment_data := jsonb_build_object(
      'source', 'merchant_stock',
      'reservationExpiresAt', null,
      'inventoryUnits', COALESCE(v_units_json, '[]'::jsonb),
      'missingUnitCount', GREATEST(v_item.quantity - v_reserved_count, 0)
    );

    UPDATE public.order_items
    SET fulfillment_data = v_fulfillment_data
    WHERE id = v_item.id;

    IF array_position(v_synced_product_ids, v_item.product_id) IS NULL THEN
      PERFORM private.sync_serialized_stock(p_merchant_id, v_item.product_id);
      v_synced_product_ids := array_append(v_synced_product_ids, v_item.product_id);
    END IF;
  END LOOP;

  SELECT count(*), sum(quantity)
  INTO v_total_items, v_total_qty
  FROM public.order_items
  WHERE order_id = p_order_id;

  IF v_total_items = 1 AND v_total_qty = 1 THEN
    SELECT fulfillment_data
    INTO v_fulfillment_data
    FROM public.order_items
    WHERE order_id = p_order_id
    LIMIT 1;

    UPDATE public.orders
    SET fulfillment_details = COALESCE(v_fulfillment_data, fulfillment_details)
    WHERE id = p_order_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'orderId', p_order_id,
    'releasedCount', v_count
  );
END;
$$;

ALTER FUNCTION private.release_order_inventory_units_internal(uuid, uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.release_order_inventory_units_internal(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.reverse_savings_redemption_for_order_internal(
  p_order_id uuid,
  p_merchant_id uuid,
  p_actor uuid,
  p_actor_type text DEFAULT 'customer',
  p_reason text DEFAULT 'Order cancelled'
) RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_redemption record;
  v_new_amount numeric;
  v_new_status text;
  v_actor_type text := COALESCE(NULLIF(pg_catalog.btrim(p_actor_type), ''), 'customer');
BEGIN
  IF v_actor_type NOT IN ('customer', 'system', 'merchant_staff') THEN
    RAISE EXCEPTION 'invalid_savings_actor_type' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('savings_reversal:' || p_order_id::text, 0)
  );

  SELECT r.id, r.goal_id, r.customer_id, r.amount, r.metadata,
         g.current_amount, g.target_amount
    INTO v_redemption
    FROM public.customer_savings_redemptions r
    JOIN public.customer_savings_goals g ON g.id = r.goal_id
   WHERE r.order_id = p_order_id
     AND r.merchant_id = p_merchant_id
   FOR UPDATE OF r, g;

  IF NOT FOUND OR COALESCE(v_redemption.metadata, '{}'::jsonb) ? 'reversed_at' THEN
    RETURN 0;
  END IF;

  v_new_amount := v_redemption.current_amount + v_redemption.amount;
  v_new_status := CASE
    WHEN v_new_amount >= v_redemption.target_amount THEN 'completed'
    ELSE 'paused'
  END;

  UPDATE public.customer_savings_goals
     SET current_amount = v_new_amount,
         status = v_new_status,
         spent_at = NULL,
         applied_order_id = CASE
           WHEN applied_order_id = p_order_id THEN NULL
           ELSE applied_order_id
         END,
         updated_at = now()
   WHERE id = v_redemption.goal_id;

  UPDATE public.customer_savings_redemptions
     SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
       'reversed_at', now(),
       'reversal_reason', p_reason
     )
   WHERE id = v_redemption.id;

  INSERT INTO public.customer_savings_events (
    goal_id, merchant_id, customer_id, event_type, actor_type, actor_id,
    metadata
  ) VALUES (
    v_redemption.goal_id, p_merchant_id, v_redemption.customer_id,
    'savings_order_redemption_reversed', v_actor_type,
    COALESCE(p_actor, v_redemption.customer_id),
    jsonb_build_object(
      'amount', v_redemption.amount,
      'order_id', p_order_id,
      'reason', p_reason,
      'redemption_id', v_redemption.id
    )
  );

  RETURN v_redemption.amount;
END;
$$;

ALTER FUNCTION private.reverse_savings_redemption_for_order_internal(
  uuid, uuid, uuid, text, text
) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.reverse_savings_redemption_for_order_internal(
  uuid, uuid, uuid, text, text
) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reverse_savings_redemption_for_order(
  p_order_id uuid,
  p_merchant_id uuid,
  p_actor uuid,
  p_reason text DEFAULT 'Order cancelled'
) RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN private.reverse_savings_redemption_for_order_internal(
    p_order_id, p_merchant_id, p_actor, 'merchant_staff', p_reason
  );
END;
$$;

ALTER FUNCTION public.reverse_savings_redemption_for_order(
  uuid, uuid, uuid, text
) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reverse_savings_redemption_for_order(
  uuid, uuid, uuid, text
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reverse_savings_redemption_for_order(
  uuid, uuid, uuid, text
) TO service_role;

CREATE OR REPLACE FUNCTION private.order_has_external_refundable_payment(
  p_order_id uuid,
  p_merchant_id uuid
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.transactions t
     WHERE t.order_id = p_order_id
       AND t.merchant_id = p_merchant_id
       AND t.transaction_type = 'payment'
       AND t.status IN ('completed', 'refund_pending', 'refunded')
       AND t.amount > 0
       AND COALESCE(public.normalized_gateway_name_v1(t.gateway), '') NOT IN (
         'WALLET', 'SAVINGS', 'STORE_CREDIT', 'CASH', 'MANUAL', 'PAY_ON_DELIVERY'
       )
  ) OR EXISTS (
    SELECT 1 FROM public.transactions r
     WHERE r.order_id = p_order_id
       AND r.merchant_id = p_merchant_id
       AND r.transaction_type = 'refund'
       AND NOT (
         r.status = 'failed'
         AND COALESCE(r.metadata->>'provider_refund_status', '') = 'failed'
         AND COALESCE(r.gateway_reference, '') !~ '^[1-9][0-9]*$'
         AND COALESCE(r.metadata->>'provider_refund_id', '') !~ '^[1-9][0-9]*$'
       )
  );
$$;

ALTER FUNCTION private.order_has_external_refundable_payment(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.order_has_external_refundable_payment(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.enqueue_order_cancellation_side_effects(
  p_order_id uuid,
  p_merchant_id uuid,
  p_refund_mode text DEFAULT 'automatic',
  p_include_customer_email boolean DEFAULT true
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_refund_mode text := COALESCE(NULLIF(pg_catalog.btrim(p_refund_mode), ''), 'automatic');
BEGIN
  IF p_include_customer_email THEN
    INSERT INTO public.order_cancellation_side_effects (
      order_id, merchant_id, step, status, claim_token, attempts
    ) VALUES (
      p_order_id, p_merchant_id, 'customer_email', 'failed',
      extensions.gen_random_uuid(), 0
    ) ON CONFLICT (order_id, step) DO NOTHING;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.transactions t
     WHERE t.order_id = p_order_id
       AND t.merchant_id = p_merchant_id
       AND t.transaction_type = 'payment'
       AND t.status IN ('completed', 'refund_pending', 'refunded')
       AND (
         v_refund_mode = 'automatic'
         OR t.status IN ('refund_pending', 'refunded')
       )
       AND t.amount > 0
       AND COALESCE(public.normalized_gateway_name_v1(t.gateway), '') NOT IN (
         'WALLET', 'SAVINGS', 'STORE_CREDIT', 'CASH', 'MANUAL', 'PAY_ON_DELIVERY'
       )
  ) OR (
    v_refund_mode = 'manual' AND EXISTS (
      SELECT 1 FROM public.transactions r
       WHERE r.order_id = p_order_id
         AND r.merchant_id = p_merchant_id
         AND r.transaction_type = 'refund'
         AND NOT (
           r.status = 'failed'
           AND COALESCE(r.metadata->>'provider_refund_status', '') = 'failed'
           AND COALESCE(r.gateway_reference, '') !~ '^[1-9][0-9]*$'
           AND COALESCE(r.metadata->>'provider_refund_id', '') !~ '^[1-9][0-9]*$'
         )
    )
  ) THEN
    INSERT INTO public.order_cancellation_side_effects (
      order_id, merchant_id, step, status, claim_token, attempts
    ) VALUES (
      p_order_id, p_merchant_id, 'refund', 'failed',
      extensions.gen_random_uuid(), 0
    ) ON CONFLICT (order_id, step) DO NOTHING;
  END IF;
END;
$$;

ALTER FUNCTION private.enqueue_order_cancellation_side_effects(uuid, uuid, text, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.enqueue_order_cancellation_side_effects(uuid, uuid, text, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

-- Single source of truth for whether a customer can self-cancel an order.
-- Any payment method and pre-cancellation payment status is allowed until the
-- order leaves fulfillment ('pending' / 'processing', never shipped/delivered),
-- gated only by real concurrency, payment-in-flight, amendment, or disbursed
-- financing locks.
CREATE OR REPLACE FUNCTION private.order_customer_cancellable(p_order_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (
      SELECT
        o.cancelled_at IS NULL
        AND o.shipping_status IN ('pending', 'processing')
        AND o.shipped_at IS NULL
        AND o.delivered_at IS NULL
        AND COALESCE(o.payment_status::text, '') <> 'refunded'
        AND NOT (
          o.shipment_booking_lock_token IS NOT NULL
          AND o.shipment_booking_started_at IS NOT NULL
          AND o.shipment_booking_started_at >
            pg_catalog.now() - pg_catalog.make_interval(secs => 900)
        )
        AND NOT EXISTS (
          SELECT 1
          FROM private.paid_order_amendments a
          WHERE a.order_id = o.id
            AND (
              a.hold_fulfillment IS TRUE
              OR a.state NOT IN ('settled', 'reversed', 'cancelled_for_recovery')
            )
        )
        AND NOT (
          (
            o.payment_status IN ('paid', 'partially_paid')
            OR COALESCE(o.amount_paid, 0) > 0
          )
          AND EXISTS (
            SELECT 1 FROM private.paid_order_amendments a WHERE a.order_id = o.id
          )
          AND o.amount_paid IS DISTINCT FROM o.total
          AND NOT private.paid_order_amendment_cancel_funding_matches(
            o.id, o.total, o.amount_paid
          )
        )
        -- Allow abandoned 'pending' checkout intents; only block active
        -- 'processing' attempts or unresolved sweep-conflict reviews.
        AND NOT EXISTS (
          SELECT 1
          FROM public.transactions t
          WHERE t.order_id = o.id
            AND t.merchant_id = o.merchant_id
            AND t.transaction_type = 'payment'
            AND (
              (
                t.status = 'processing'
                AND COALESCE(t.metadata->>'abandoned_sweep_resolution', '') NOT IN (
                  'missing_reference',
                  'invalid_reference',
                  'terminal_evidence_mismatch'
                )
              )
              OR (
                t.status IN ('pending', 'processing')
                AND t.metadata->>'abandoned_sweep_resolution' IN (
                  'verified_capture_mismatch_reviewed',
                  'merchant_invoice_partial_conflict_reviewed'
                )
                AND EXISTS (
                  SELECT 1
                  FROM public.reconciliation_review r
                  WHERE r.resolved_at IS NULL
                    AND (
                      r.txn_id = t.id
                      OR r.metadata->'captured_attempts' ? t.id::text
                      OR r.metadata->'mismatched_attempts' ? t.id::text
                    )
                )
              )
            )
        )
        AND NOT EXISTS (
          SELECT 1
          FROM public.transactions r
          WHERE r.order_id = o.id
            AND r.merchant_id = o.merchant_id
            AND r.transaction_type = 'refund'
            AND r.status IN ('pending', 'processing')
        )
        AND (
          o.payment_method IS DISTINCT FROM 'uba_redvault'
          OR (
            o.payment_status = 'unpaid'
            AND NOT EXISTS (
              SELECT 1
              FROM private.uba_redvault_payment_attempts attempt
              WHERE attempt.order_id = o.id
                AND attempt.state IN (
                  'initializing', 'indeterminate', 'initialized',
                  'captured_held', 'capture_evidence_review', 'approved'
                )
            )
            AND NOT EXISTS (
              SELECT 1
              FROM private.uba_redvault_refunds refund
              JOIN private.uba_redvault_payment_attempts attempt
                ON attempt.id = refund.attempt_id
              WHERE attempt.order_id = o.id
                AND refund.state IN (
                  'pending', 'processing', 'needs_reconciliation', 'processed'
                )
            )
          )
        )
        AND (
          o.payment_method IS DISTINCT FROM 'oxygen'
          OR NOT EXISTS (
            SELECT 1
            FROM public.oxygen_workflows w
            WHERE w.order_id = o.id
              AND (
                COALESCE(o.payment_status::text, '') = 'paid'
                OR (
                  w.stage IN ('booked', 'approval_required')
                  AND COALESCE(
                    NULLIF(pg_catalog.lower(pg_catalog.btrim(o.payment_status::text)), ''),
                    'unpaid'
                  ) NOT IN ('unpaid', 'pending')
                )
                OR w.stage NOT IN (
                  'application_required', 'eligibility_required',
                  'kyc_required', 'plan_required', 'booked', 'approval_required'
                )
                OR EXISTS (
                  SELECT 1 FROM oxygen_private.commands c
                  WHERE c.workflow_id = w.id
                    AND c.status IN ('queued', 'executing', 'indeterminate')
                )
                OR EXISTS (
                  SELECT 1 FROM oxygen_private.payment_recovery p
                  WHERE p.workflow_id = w.id
                )
                OR EXISTS (
                  SELECT 1 FROM oxygen_private.general_activations ga
                  WHERE ga.workflow_id = w.id
                )
                OR EXISTS (
                  SELECT 1 FROM oxygen_private.provider_states s
                  WHERE s.workflow_id = w.id
                    AND COALESCE(s.state->>'paymentComplete', '') = 'true'
                )
              )
          )
        )
        -- Non-Oxygen BNPL lenders (credit_direct, credpal, klump) have no
        -- automated loan-cancellation release API. Allow self-service
        -- cancellation while the checkout is still unpaid/pending with zero
        -- captured payments, but fail closed once financed/disbursed so a
        -- borrower cannot orphan a live lender obligation.
        AND (
          COALESCE(pg_catalog.lower(pg_catalog.btrim(o.payment_method::text)), '')
            NOT IN ('credit_direct', 'credpal', 'klump')
          OR (
            COALESCE(pg_catalog.lower(pg_catalog.btrim(o.payment_status::text)), 'unpaid')
              IN ('unpaid', 'pending')
            AND COALESCE(o.amount_paid, 0) <= 0
            AND NOT EXISTS (
              SELECT 1
              FROM public.transactions bnpl_tx
              WHERE bnpl_tx.order_id = o.id
                AND bnpl_tx.merchant_id = o.merchant_id
                AND bnpl_tx.transaction_type = 'payment'
                AND bnpl_tx.status IN ('completed', 'refund_pending', 'refunded')
            )
            AND NOT EXISTS (
              SELECT 1
              FROM public.reconciliation_review rr
              WHERE rr.order_id = o.id
                AND rr.issue_type = 'credit_direct_confirmation_missing'
                AND rr.resolved_at IS NULL
            )
          )
        )
      FROM public.orders o
      WHERE o.id = p_order_id
    ),
    false
  );
$$;

ALTER FUNCTION private.order_customer_cancellable(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.order_customer_cancellable(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Keep the write-boundary trigger aligned with the workflow safety boundary:
-- pre-booking Oxygen drafts can be cancelled directly. Booked or
-- approval-pending loans can be cancelled atomically by customers only inside
-- public.cancel_order_as_customer (which sets the tx-local release GUC so
-- post-commit Oxygen cancel_booking can release the provider booking cleanly),
-- whereas direct SQL updates on booked/approval_required workflows and
-- payment_recovery / general_activations / paid bookings remain blocked.
CREATE OR REPLACE FUNCTION oxygen_private.guard_customer_cancellation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workflow public.oxygen_workflows%ROWTYPE;
  v_customer_booking_release boolean := false;
BEGIN
  IF NEW.cancelled_by IN ('customer', 'merchant')
     AND NEW.shipping_status = 'cancelled'
     AND OLD.shipping_status IS DISTINCT FROM 'cancelled'
     AND OLD.payment_method = 'oxygen' THEN
    SELECT * INTO v_workflow
    FROM public.oxygen_workflows
    WHERE order_id = OLD.id
    FOR UPDATE;

    v_customer_booking_release := FOUND
      AND NEW.cancelled_by = 'customer'
      AND v_workflow.stage IN ('booked', 'approval_required')
      AND pg_catalog.current_setting('baci.oxygen_customer_booking_release', true)
        IS NOT DISTINCT FROM OLD.id::text;

    IF FOUND AND (
      (
        NOT v_customer_booking_release
        AND v_workflow.stage NOT IN (
          'application_required', 'eligibility_required',
          'kyc_required', 'plan_required'
        )
      )
      OR EXISTS (
        SELECT 1 FROM oxygen_private.commands c
        WHERE c.workflow_id = v_workflow.id
          AND c.status IN ('queued', 'executing', 'indeterminate')
      )
      OR EXISTS (
        SELECT 1 FROM oxygen_private.payment_recovery p
        WHERE p.workflow_id = v_workflow.id
      )
      OR EXISTS (
        SELECT 1 FROM oxygen_private.general_activations ga
        WHERE ga.workflow_id = v_workflow.id
      )
      OR EXISTS (
        SELECT 1 FROM oxygen_private.provider_states s
        WHERE s.workflow_id = v_workflow.id
          AND (
            (NOT v_customer_booking_release AND (s.state ? 'bookingReference' OR s.state ? 'booking'))
            OR COALESCE(s.state->>'paymentComplete', '') = 'true'
          )
      )
    ) THEN
      RAISE EXCEPTION 'order_not_cancellable' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION oxygen_private.guard_customer_cancellation()
  FROM PUBLIC, anon, authenticated;

-- Durable retry queue for Oxygen loan booking releases (`cancel_booking`)
-- after an unpaid booked/approval_required order is cancelled in Postgres.
CREATE TABLE IF NOT EXISTS oxygen_private.booking_cancellation_jobs (
  workflow_id uuid PRIMARY KEY REFERENCES public.oxygen_workflows(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'exhausted')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 12),
  claim_key uuid,
  command_id uuid REFERENCES oxygen_private.commands(id) ON DELETE SET NULL,
  next_retry_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  last_error text,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

ALTER TABLE oxygen_private.booking_cancellation_jobs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS booking_cancellation_jobs_no_direct_access ON oxygen_private.booking_cancellation_jobs;
CREATE POLICY booking_cancellation_jobs_no_direct_access ON oxygen_private.booking_cancellation_jobs
  AS RESTRICTIVE TO authenticated USING (false) WITH CHECK (false);
REVOKE ALL ON oxygen_private.booking_cancellation_jobs
  FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS oxygen_booking_cancellation_jobs_due
  ON oxygen_private.booking_cancellation_jobs (next_retry_at)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS oxygen_booking_cancellation_jobs_order_id_idx
  ON oxygen_private.booking_cancellation_jobs (order_id);
CREATE INDEX IF NOT EXISTS oxygen_booking_cancellation_jobs_merchant_id_idx
  ON oxygen_private.booking_cancellation_jobs (merchant_id);
CREATE INDEX IF NOT EXISTS oxygen_booking_cancellation_jobs_command_id_idx
  ON oxygen_private.booking_cancellation_jobs (command_id)
  WHERE command_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS oxygen_private.precheck_verifications (
  workflow_id uuid PRIMARY KEY REFERENCES public.oxygen_workflows(id) ON DELETE CASCADE,
  workflow_version integer NOT NULL,
  booking_reference text NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  expires_at timestamptz NOT NULL
);

ALTER TABLE oxygen_private.precheck_verifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS precheck_verifications_no_direct_access ON oxygen_private.precheck_verifications;
CREATE POLICY precheck_verifications_no_direct_access ON oxygen_private.precheck_verifications
  AS RESTRICTIVE TO authenticated USING (false) WITH CHECK (false);
REVOKE ALL ON oxygen_private.precheck_verifications
  FROM PUBLIC, anon, authenticated, service_role;

-- Prevent stale in-flight completions (e.g. a slow refresh_details finishing
-- after flag_paid_booking or reconciliation moved the workflow) from reverting
-- stage or overwriting paid-booking evidence.
CREATE OR REPLACE FUNCTION oxygen_private.record_command(
  p_id uuid,
  p_outcome text,
  p_stage text
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_workflow uuid;
  v_version integer;
  v_current_stage text;
  v_status text;
  v_expected_version integer;
  v_target_stage text;
  v_ps_state jsonb;
BEGIN
  IF p_outcome NOT IN ('succeeded', 'indeterminate', 'failed')
    OR p_stage = 'activated'
    OR (p_outcome = 'indeterminate' AND p_stage <> 'reconciliation_required') THEN
    RAISE EXCEPTION 'Unsupported workflow result' USING ERRCODE = '22023';
  END IF;

  SELECT w.id, w.version, w.stage
    INTO v_workflow, v_version, v_current_stage
    FROM public.oxygen_workflows w
    JOIN oxygen_private.commands c ON c.workflow_id = w.id
   WHERE c.id = p_id
   FOR UPDATE OF w;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Command not found';
  END IF;

  SELECT c.status, c.expected_version
    INTO v_status, v_expected_version
    FROM oxygen_private.commands c
   WHERE c.id = p_id
   FOR UPDATE;
  IF v_status <> 'executing' THEN
    RAISE EXCEPTION 'Command is not executing';
  END IF;

  IF p_outcome = 'succeeded'
     AND (
       v_expected_version IS DISTINCT FROM v_version
       OR v_current_stage IN ('reconciliation_required', 'activated')
     ) THEN
    RAISE EXCEPTION 'Stale workflow command' USING ERRCODE = '40001';
  END IF;

  IF p_outcome = 'indeterminate' AND v_current_stage = 'activated' THEN
    RAISE EXCEPTION 'Stale workflow command' USING ERRCODE = '40001';
  END IF;

  UPDATE oxygen_private.commands
     SET status = p_outcome,
         completed_at = pg_catalog.now()
   WHERE id = p_id;

  IF p_outcome = 'failed' THEN
    v_target_stage := v_current_stage;
  ELSIF p_outcome = 'indeterminate' THEN
    v_target_stage := 'reconciliation_required';
  ELSE
    v_target_stage := p_stage;
    IF v_target_stage = 'payment_required' THEN
      SELECT ps.state
        INTO v_ps_state
        FROM oxygen_private.provider_states ps
       WHERE ps.workflow_id = v_workflow;
      IF COALESCE((v_ps_state->>'paymentComplete')::boolean, false)
         AND COALESCE((v_ps_state->>'setupComplete')::boolean, false) THEN
        v_target_stage := 'ready_for_activation';
      END IF;
    END IF;
  END IF;

  UPDATE public.oxygen_workflows
     SET stage = v_target_stage,
         version = v_version + 1,
         updated_at = pg_catalog.now()
   WHERE id = v_workflow;

  INSERT INTO oxygen_private.history (workflow_id, command_id, stage, version)
  VALUES (v_workflow, p_id, v_target_stage, v_version + 1);
END;
$$;
REVOKE ALL ON FUNCTION oxygen_private.record_command(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION oxygen_private.record_command(uuid, text, text) TO oxygen_workflow_worker;

CREATE OR REPLACE FUNCTION oxygen_private.sync_booking_cancellation_job()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.stage = 'reconciliation_required' THEN
    UPDATE oxygen_private.booking_cancellation_jobs
       SET status = 'exhausted',
           claim_key = NULL,
           last_error = COALESCE(last_error, 'booking_cancellation_requires_reconciliation'),
           updated_at = pg_catalog.now()
     WHERE workflow_id = NEW.id
       AND status = 'pending';
  ELSIF NEW.stage NOT IN ('booked', 'approval_required') THEN
    UPDATE oxygen_private.booking_cancellation_jobs
       SET status = 'completed',
           claim_key = NULL,
           completed_at = COALESCE(completed_at, pg_catalog.now()),
           last_error = NULL,
           updated_at = pg_catalog.now()
     WHERE workflow_id = NEW.id
       AND status IN ('pending', 'exhausted');
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION oxygen_private.sync_booking_cancellation_job()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS oxygen_sync_booking_cancellation_job ON public.oxygen_workflows;
CREATE TRIGGER oxygen_sync_booking_cancellation_job
  AFTER UPDATE OF stage ON public.oxygen_workflows
  FOR EACH ROW
  WHEN (OLD.stage IS DISTINCT FROM NEW.stage)
  EXECUTE FUNCTION oxygen_private.sync_booking_cancellation_job();

DO $oxygen_runtime_cancel$
DECLARE
  definition text;
  needle text;
  occurrences integer;
BEGIN
  definition := pg_catalog.pg_get_functiondef('oxygen_private.runtime(text,uuid,jsonb)'::regprocedure);

  needle := 'o.currency,o.payment_status,o.cancelled_at,o.shipping_address,o.payment_method';
  occurrences := (length(definition) - length(replace(definition, needle, ''))) / length(needle);
  IF occurrences <> 1 THEN
    RAISE EXCEPTION 'Unexpected Oxygen runtime projection count for cancelled_by: %', occurrences;
  END IF;
  definition := replace(definition, needle, 'o.currency,o.payment_status,o.cancelled_at,o.shipping_address,o.payment_method,o.cancelled_by');

  needle := 'AND v_order.payment_method=''oxygen'' AND COALESCE(NULLIF(pg_catalog.lower(pg_catalog.btrim(v_order.payment_status)),''''),''unpaid'') IN (''unpaid'',''pending'') AND v_order.cancelled_at IS NULL';
  occurrences := (length(definition) - length(replace(definition, needle, ''))) / length(needle);
  IF occurrences <> 1 THEN
    RAISE EXCEPTION 'Unexpected Oxygen runtime executionEnabled cancelled_at pattern count: %', occurrences;
  END IF;
  definition := replace(
    definition,
    needle,
    'AND v_order.payment_method=''oxygen'' AND COALESCE(NULLIF(pg_catalog.lower(pg_catalog.btrim(v_order.payment_status)),''''),''unpaid'') IN (''unpaid'',''pending'') AND (v_order.cancelled_at IS NULL OR (coalesce((p_payload->>''forBookingCancellation'')::boolean,false) AND v_order.cancelled_by IN (''customer'',''merchant'') AND w.stage IN (''booked'',''approval_required'') AND NOT EXISTS (SELECT 1 FROM oxygen_private.payment_recovery pr WHERE pr.workflow_id=w.id) AND NOT EXISTS (SELECT 1 FROM oxygen_private.general_activations ga WHERE ga.workflow_id=w.id) AND NOT EXISTS (SELECT 1 FROM oxygen_private.provider_states ps WHERE ps.workflow_id=w.id AND COALESCE(ps.state->>''paymentComplete'','''')=''true'')))'
  );

  needle := $reconcile_needle$  ELSIF p_operation='reconcile' AND v_action NOT IN ('refresh_kyc','refresh_payment_setup') THEN
    RAISE EXCEPTION 'Unsupported reconciliation' USING ERRCODE='22023';
  END IF;$reconcile_needle$;
  occurrences := (length(definition) - length(replace(definition, needle, ''))) / length(needle);
  IF occurrences <> 1 THEN
    RAISE EXCEPTION 'Unexpected Oxygen runtime reconcile guard pattern count: %', occurrences;
  END IF;
  definition := replace(
    definition,
    needle,
    $reconcile_replacement$  ELSIF p_operation='reconcile' AND v_action='cancel_booking' THEN
    IF w.stage NOT IN ('booked','approval_required')
      OR v_order.payment_method IS DISTINCT FROM 'oxygen'
      OR COALESCE(NULLIF(pg_catalog.lower(pg_catalog.btrim(v_order.payment_status)),''),'unpaid') NOT IN ('unpaid','pending')
      OR v_order.cancelled_at IS NULL
      OR v_order.cancelled_by NOT IN ('customer','merchant')
      OR EXISTS (SELECT 1 FROM oxygen_private.payment_recovery pr WHERE pr.workflow_id=w.id)
      OR EXISTS (SELECT 1 FROM oxygen_private.general_activations ga WHERE ga.workflow_id=w.id)
      OR EXISTS (SELECT 1 FROM oxygen_private.provider_states ps WHERE ps.workflow_id=w.id AND COALESCE(ps.state->>'paymentComplete','')='true')
      OR NOT EXISTS (
        SELECT 1 FROM oxygen_private.booking_cancellation_jobs j
        WHERE j.workflow_id=w.id AND j.status='pending' AND j.claim_key=v_key
      ) THEN
      RAISE EXCEPTION 'Unsupported reconciliation' USING ERRCODE='22023';
    END IF;
  ELSIF p_operation='reconcile' AND v_action NOT IN ('refresh_kyc','refresh_payment_setup') THEN
    RAISE EXCEPTION 'Unsupported reconciliation' USING ERRCODE='22023';
  END IF;$reconcile_replacement$
  );

  needle := 'IF v_order.cancelled_at IS NOT NULL OR v_order.currency<>''NGN''';
  occurrences := (length(definition) - length(replace(definition, needle, ''))) / length(needle);
  IF occurrences <> 1 THEN
    RAISE EXCEPTION 'Unexpected Oxygen runtime enqueue cancelled_at pattern count: %', occurrences;
  END IF;
  definition := replace(
    definition,
    needle,
    'IF (v_order.cancelled_at IS NOT NULL AND NOT (p_operation IN (''enqueue'',''reconcile'') AND v_action=''cancel_booking'' AND v_order.cancelled_by IN (''customer'',''merchant'') AND v_order.payment_method=''oxygen'' AND COALESCE(NULLIF(pg_catalog.lower(pg_catalog.btrim(v_order.payment_status)),''''),''unpaid'') IN (''unpaid'',''pending'') AND w.stage IN (''booked'',''approval_required'') AND NOT EXISTS (SELECT 1 FROM oxygen_private.payment_recovery pr WHERE pr.workflow_id=w.id) AND NOT EXISTS (SELECT 1 FROM oxygen_private.general_activations ga WHERE ga.workflow_id=w.id) AND NOT EXISTS (SELECT 1 FROM oxygen_private.provider_states ps WHERE ps.workflow_id=w.id AND COALESCE(ps.state->>''paymentComplete'','''')=''true''))) OR v_order.currency<>''NGN'''
  );

  needle := $state_needle$   ON CONFLICT(workflow_id) DO UPDATE SET
    state=excluded.state,$state_needle$;
  occurrences := (length(definition) - length(replace(definition, needle, ''))) / length(needle);
  IF occurrences <> 1 THEN
    RAISE EXCEPTION 'Unexpected Oxygen runtime provider_states upsert pattern count: %', occurrences;
  END IF;
  definition := replace(
    definition,
    needle,
    $state_replacement$   ON CONFLICT(workflow_id) DO UPDATE SET
    state=
      CASE WHEN (COALESCE(saved.state->>'paymentComplete','')='true'
        OR COALESCE(saved.state->>'setupComplete','')='true')
        AND (
          NULLIF(pg_catalog.btrim(saved.state->>'bookingReference'),'') IS NULL
          OR NULLIF(pg_catalog.btrim(excluded.state->>'bookingReference'),'') IS NULL
          OR NULLIF(pg_catalog.btrim(saved.state->>'bookingReference'),'')
             = NULLIF(pg_catalog.btrim(excluded.state->>'bookingReference'),'')
        )
        THEN excluded.state
          || pg_catalog.jsonb_build_object(
               'paymentComplete',
               COALESCE((saved.state->>'paymentComplete')::boolean, false)
                 OR COALESCE((excluded.state->>'paymentComplete')::boolean, false)
             )
          || CASE WHEN saved.state ? 'setupComplete' OR excluded.state ? 'setupComplete'
               THEN pg_catalog.jsonb_build_object(
                 'setupComplete',
                 COALESCE((saved.state->>'setupComplete')::boolean, false)
                   OR COALESCE((excluded.state->>'setupComplete')::boolean, false)
               )
               ELSE '{}'::jsonb END
          || CASE WHEN saved.state ? 'paymentCompletedAt'
               THEN pg_catalog.jsonb_build_object(
                 'paymentCompletedAt',
                 COALESCE(excluded.state->'paymentCompletedAt', saved.state->'paymentCompletedAt')
               )
               ELSE '{}'::jsonb END
        ELSE excluded.state
      END,$state_replacement$
  );

  needle := '  INSERT INTO oxygen_private.provider_states AS saved (workflow_id,state,eligibility_failure_reason)';
  occurrences := (length(definition) - length(replace(definition, needle, ''))) / length(needle);
  IF occurrences <> 1 THEN
    RAISE EXCEPTION 'Unexpected Oxygen runtime finish pattern count: %', occurrences;
  END IF;
  definition := replace(
    definition,
    needle,
    $read_finish_replacement$  IF c.status='executing'
   AND c.command->>'action' IN ('refresh_details','refresh_eligibility','refresh_kyc','refresh_payment_setup')
   AND (c.expected_version IS DISTINCT FROM w.version OR w.stage IN ('reconciliation_required','activated')) THEN
   UPDATE oxygen_private.commands
      SET status='failed', completed_at=pg_catalog.now()
    WHERE id=c.id AND status='executing';
   RETURN jsonb_build_object('recorded',true,'stale',true);
  END IF;
  INSERT INTO oxygen_private.provider_states AS saved (workflow_id,state,eligibility_failure_reason)$read_finish_replacement$
  );

  EXECUTE definition;
END $oxygen_runtime_cancel$;

DO $merchant_cancel_lock_order$
DECLARE
  definition text;
  needle text;
  occurrences integer;
BEGIN
  definition := pg_catalog.pg_get_functiondef('public.cancel_order_as_merchant(uuid,text,text)'::regprocedure);
  needle := '  SELECT o.merchant_id, o.shipping_status, o.cancelled_at,';
  occurrences := (length(definition) - length(replace(definition, needle, ''))) / length(needle);
  IF occurrences <> 1 THEN
    RAISE EXCEPTION 'Unexpected merchant cancel lock pattern count: %', occurrences;
  END IF;
  definition := replace(
    definition,
    needle,
    '  PERFORM 1 FROM public.oxygen_workflows w WHERE w.order_id = p_order_id FOR UPDATE;' || E'\n' || needle
  );
  EXECUTE definition;
END $merchant_cancel_lock_order$;

CREATE OR REPLACE FUNCTION oxygen_private.record_funded_cancellation_reconciliation(
  p_workflow_id uuid,
  p_setup_complete boolean DEFAULT false,
  p_observed_booking_ref text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_wf record;
  v_order_rec record;
  v_observed_ref text := NULLIF(pg_catalog.btrim(p_observed_booking_ref), '');
  v_current_ref text;
  v_same_booking boolean := true;
  v_booking_ref text;
  v_issue_type text;
  v_cancelled boolean := false;
BEGIN
  SELECT w.id, w.order_id, w.stage, w.version
    INTO v_wf
    FROM public.oxygen_workflows w
   WHERE w.id = p_workflow_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT NULLIF(pg_catalog.btrim(s.state->>'bookingReference'), '')
    INTO v_current_ref
    FROM oxygen_private.provider_states s
   WHERE s.workflow_id = p_workflow_id
   FOR SHARE;

  v_same_booking :=
    v_observed_ref IS NULL
    OR v_current_ref IS NULL
    OR v_current_ref = v_observed_ref;

  IF v_same_booking THEN
    DELETE FROM oxygen_private.precheck_verifications
     WHERE workflow_id = p_workflow_id;

    UPDATE oxygen_private.provider_states s
       SET state = s.state || pg_catalog.jsonb_build_object(
         'paymentComplete', true,
         'setupComplete',
         COALESCE((s.state->>'setupComplete')::boolean, false)
           OR COALESCE(p_setup_complete, false)
       )
     WHERE s.workflow_id = p_workflow_id;

    IF v_wf.stage IN ('booked', 'approval_required') THEN
      UPDATE public.oxygen_workflows w
         SET stage = 'reconciliation_required',
             version = w.version + 1,
             updated_at = pg_catalog.now()
       WHERE w.id = p_workflow_id;

      INSERT INTO oxygen_private.history (workflow_id, command_id, stage, version)
      VALUES (p_workflow_id, NULL, 'reconciliation_required', v_wf.version + 1);
    END IF;
  END IF;

  SELECT o.id, o.merchant_id, o.cancelled_at, o.shipping_status
    INTO v_order_rec
    FROM public.orders o
   WHERE o.id = v_wf.order_id
   FOR SHARE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  v_cancelled :=
    v_order_rec.cancelled_at IS NOT NULL
    OR v_order_rec.shipping_status IN ('cancelled', 'canceled');

  -- Defined ops resolution when Oxygen funding finished on the checked booking
  -- (or on a superseded booking whose reference changed while checking): preserve
  -- current order/booking state and file an idempotent reconciliation ticket.
  IF NOT v_same_booking OR v_cancelled THEN
    v_booking_ref := COALESCE(v_observed_ref, v_current_ref, 'oxygen:' || p_workflow_id::text);
    v_issue_type := CASE
      WHEN v_cancelled THEN 'payment_received_after_cancellation'
      ELSE 'duplicate_payment_capture_requires_review'
    END;

    INSERT INTO public.reconciliation_review (
      issue_type,
      merchant_id,
      order_id,
      paystack_ref,
      reason,
      metadata
    ) VALUES (
      v_issue_type,
      v_order_rec.merchant_id,
      v_order_rec.id,
      v_booking_ref,
      CASE
        WHEN NOT v_same_booking
          THEN 'Oxygen split payment completed on an earlier booking reference after workflow switched bookings; manual operator reconciliation required.'
        ELSE 'Oxygen split payment completed before post-cancel loan release could execute; issue manual refund or operator reconciliation.'
      END,
      pg_catalog.jsonb_build_object(
        'source', 'oxygen_booking_cancellation',
        'workflow_id', p_workflow_id,
        'booking_reference', v_booking_ref,
        'current_booking_reference', v_current_ref,
        'setup_complete', COALESCE(p_setup_complete, false)
      )
    )
    ON CONFLICT DO NOTHING;

    IF NOT EXISTS (
      SELECT 1
      FROM public.order_audit_events e
      WHERE e.order_id = v_order_rec.id
        AND e.change_category = 'internal'
        AND e.metadata->>'operation' = 'oxygen_funded_booking_after_cancellation'
        AND e.metadata->>'workflow_id' = p_workflow_id::text
        AND (e.metadata->>'booking_reference') IS NOT DISTINCT FROM v_booking_ref
    ) THEN
      INSERT INTO public.order_audit_events (
        merchant_id,
        order_id,
        actor_user_id,
        action,
        change_category,
        changed_fields,
        before_snapshot,
        after_snapshot,
        metadata
      ) VALUES (
        v_order_rec.merchant_id,
        v_order_rec.id,
        COALESCE((SELECT auth.uid()), v_order_rec.merchant_id),
        'order.update',
        'internal',
        ARRAY['cancellation_refund_mode'],
        pg_catalog.jsonb_build_object(
          'shipping_status', v_order_rec.shipping_status,
          'cancelled_at', v_order_rec.cancelled_at
        ),
        pg_catalog.jsonb_build_object(
          'reconciliation_issue', v_issue_type
        ),
        pg_catalog.jsonb_build_object(
          'operation', 'oxygen_funded_booking_after_cancellation',
          'workflow_id', p_workflow_id,
          'booking_reference', v_booking_ref
        )
      );
    END IF;
  END IF;
END;
$$;

ALTER FUNCTION oxygen_private.record_funded_cancellation_reconciliation(uuid, boolean, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION oxygen_private.record_funded_cancellation_reconciliation(uuid, boolean, text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION oxygen_private.record_unreleased_booking_reconciliation(
  p_workflow_id uuid,
  p_exhausted_by_attempts boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_wf record;
  v_order_rec record;
  v_booking_ref text;
BEGIN
  SELECT w.id, w.order_id
    INTO v_wf
    FROM public.oxygen_workflows w
   WHERE w.id = p_workflow_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT o.id, o.merchant_id, o.cancelled_at, o.shipping_status
    INTO v_order_rec
    FROM public.orders o
   WHERE o.id = v_wf.order_id
   FOR SHARE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT NULLIF(pg_catalog.btrim(s.state->>'bookingReference'), '')
    INTO v_booking_ref
    FROM oxygen_private.provider_states s
   WHERE s.workflow_id = p_workflow_id
   FOR SHARE;

  INSERT INTO public.reconciliation_review (
    issue_type,
    merchant_id,
    order_id,
    paystack_ref,
    reason,
    metadata
  ) VALUES (
    'gateway_payment_wedge_requires_review',
    v_order_rec.merchant_id,
    v_order_rec.id,
    COALESCE(v_booking_ref, 'oxygen-release:' || p_workflow_id::text),
    CASE
      WHEN COALESCE(p_exhausted_by_attempts, false)
        THEN 'Oxygen booking cancellation retries exhausted for cancelled order; manual provider release required.'
      ELSE 'Oxygen booking cancellation ended in an uncertain state for cancelled order; verify and release manually.'
    END,
    pg_catalog.jsonb_build_object(
      'source', 'oxygen_booking_cancellation',
      'workflow_id', p_workflow_id,
      'booking_reference', v_booking_ref,
      'exhausted_by_attempts', COALESCE(p_exhausted_by_attempts, false)
    )
  )
  ON CONFLICT DO NOTHING;

  IF NOT EXISTS (
    SELECT 1
    FROM public.order_audit_events e
    WHERE e.order_id = v_order_rec.id
      AND e.change_category = 'internal'
      AND e.metadata->>'operation' = 'oxygen_booking_release_requires_reconciliation'
      AND e.metadata->>'workflow_id' = p_workflow_id::text
  ) THEN
    INSERT INTO public.order_audit_events (
      merchant_id,
      order_id,
      actor_user_id,
      action,
      change_category,
      changed_fields,
      before_snapshot,
      after_snapshot,
      metadata
    ) VALUES (
      v_order_rec.merchant_id,
      v_order_rec.id,
      COALESCE((SELECT auth.uid()), v_order_rec.merchant_id),
      'order.update',
      'internal',
      ARRAY['cancellation_refund_mode'],
      pg_catalog.jsonb_build_object(
        'shipping_status', v_order_rec.shipping_status,
        'cancelled_at', v_order_rec.cancelled_at
      ),
      pg_catalog.jsonb_build_object(
        'reconciliation_issue', 'gateway_payment_wedge_requires_review'
      ),
      pg_catalog.jsonb_build_object(
        'operation', 'oxygen_booking_release_requires_reconciliation',
        'workflow_id', p_workflow_id,
        'booking_reference', v_booking_ref,
        'exhausted_by_attempts', COALESCE(p_exhausted_by_attempts, false)
      )
    );
  END IF;
END;
$$;

ALTER FUNCTION oxygen_private.record_unreleased_booking_reconciliation(uuid, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION oxygen_private.record_unreleased_booking_reconciliation(uuid, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.oxygen_booking_cancellation_background(
  p_operation text,
  p_partner text,
  p_environment text,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_candidate record;
  v_stale record;
  v_queued jsonb;
  v_new_key uuid;
  v_workflow_id uuid;
  v_outcome text;
  v_error text;
  v_reconcile_required boolean := false;
  v_funded boolean := false;
  v_setup_complete boolean := false;
  v_filter_order_id uuid;
  v_claim_attempt integer := 0;
  v_poison_error text;
  v_recorded boolean := false;
  v_job_exhausted_reconcile boolean := false;
  v_retired_cmd boolean := false;
  v_reconcile_recorded boolean := false;
  v_exhausted_by_attempts boolean := false;
  v_job_command_id uuid;
  v_cmd_status text;
  v_workflow_version integer;
  v_booking_ref text;
  v_observed_at timestamptz;
  v_expires_at timestamptz;
  v_now timestamptz;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR p_environment NOT IN ('staging', 'production')
     OR NOT EXISTS (
       SELECT 1 FROM oxygen_private.runtime_bindings b
       WHERE b.worker_user_id = (SELECT auth.uid())
         AND b.partner_reference = p_partner
         AND b.environment = p_environment
         AND b.enabled
     ) THEN
    RAISE EXCEPTION 'Worker unavailable' USING ERRCODE = '42501';
  END IF;

  IF p_operation = 'claim' THEN
    IF NULLIF(pg_catalog.btrim(COALESCE(p_payload->>'orderId', '')), '') IS NOT NULL THEN
      BEGIN
        v_filter_order_id := pg_catalog.btrim(p_payload->>'orderId')::uuid;
      EXCEPTION WHEN invalid_text_representation THEN
        RETURN NULL;
      END;
    END IF;

    UPDATE oxygen_private.booking_cancellation_jobs j
       SET status = 'completed',
           claim_key = NULL,
           completed_at = COALESCE(j.completed_at, pg_catalog.now()),
           last_error = NULL,
           updated_at = pg_catalog.now()
      FROM public.oxygen_workflows w
      JOIN oxygen_private.runtime_bindings b ON b.merchant_id = w.merchant_id
     WHERE w.id = j.workflow_id
       AND b.worker_user_id = (SELECT auth.uid())
       AND b.partner_reference = p_partner
       AND b.enabled
       AND b.environment = p_environment
       AND w.environment = p_environment
       AND j.status = 'pending'
       AND w.stage NOT IN ('booked', 'approval_required', 'reconciliation_required');

    -- Recover stale executing cancel_booking commands whose worker died after
    -- claiming the provider lease (30s HTTP timeout per call + buffer). Because
    -- cancel_booking mutates provider state, an interrupted executing command has
    -- an unknown outcome and must transition to indeterminate /
    -- reconciliation_required so the workflow and retry job are never stranded.
    FOR v_stale IN
      SELECT w.id AS workflow_id, c.id AS command_id
        FROM oxygen_private.booking_cancellation_jobs j
        JOIN public.oxygen_workflows w ON w.id = j.workflow_id
        JOIN oxygen_private.runtime_bindings b ON b.merchant_id = w.merchant_id
        JOIN oxygen_private.commands c
          ON c.workflow_id = w.id
         AND c.command->>'action' = 'cancel_booking'
         AND c.expected_version = w.version
         AND c.status = 'executing'
         AND (j.command_id IS NULL OR c.id = j.command_id)
       WHERE b.worker_user_id = (SELECT auth.uid())
         AND b.partner_reference = p_partner
         AND b.enabled
         AND b.environment = p_environment
         AND w.environment = p_environment
         AND j.status = 'pending'
         AND w.stage IN ('booked', 'approval_required')
         AND c.started_at IS NOT NULL
         AND c.started_at < pg_catalog.clock_timestamp() - interval '3 minutes'
       ORDER BY w.id, c.id
       FOR UPDATE OF w, c, j SKIP LOCKED
    LOOP
      UPDATE oxygen_private.booking_cancellation_jobs
         SET last_error = COALESCE(last_error, 'booking_cancellation_claim_interrupted'),
             updated_at = pg_catalog.now()
       WHERE workflow_id = v_stale.workflow_id
         AND status = 'pending';

      PERFORM oxygen_private.record_command(
        v_stale.command_id,
        'indeterminate',
        'reconciliation_required'
      );
    END LOOP;

    -- Retire stale unclaimed queued cancel_booking commands (e.g. if an immediate
    -- post-cancel route attempt crashed between enqueue and runtime claim) so
    -- the durable background job can enqueue a replacement attempt.
    UPDATE oxygen_private.commands c
       SET status = 'failed',
           completed_at = pg_catalog.clock_timestamp()
      FROM oxygen_private.booking_cancellation_jobs j
      JOIN public.oxygen_workflows w ON w.id = j.workflow_id
      JOIN oxygen_private.runtime_bindings b ON b.merchant_id = w.merchant_id
     WHERE c.workflow_id = w.id
       AND b.worker_user_id = (SELECT auth.uid())
       AND b.partner_reference = p_partner
       AND b.enabled
       AND b.environment = p_environment
       AND w.environment = p_environment
       AND j.status = 'pending'
       AND j.command_id IS DISTINCT FROM c.id
       AND c.command->>'action' = 'cancel_booking'
       AND c.expected_version = w.version
       AND c.status = 'queued'
       AND c.started_at IS NULL
       AND c.created_at < pg_catalog.clock_timestamp() - interval '2 minutes';

    -- Sweep final-attempt or reconciliation-bound jobs whose lease expired without finish()
    -- so abandoned worker crashes cannot strand them in pending indefinitely.
    WITH swept AS (
      UPDATE oxygen_private.booking_cancellation_jobs j
         SET status = 'exhausted',
             claim_key = NULL,
             last_error = COALESCE(j.last_error, 'booking_cancellation_claim_abandoned'),
             updated_at = pg_catalog.now()
        FROM public.oxygen_workflows w
        JOIN oxygen_private.runtime_bindings b ON b.merchant_id = w.merchant_id
       WHERE w.id = j.workflow_id
         AND b.worker_user_id = (SELECT auth.uid())
         AND b.partner_reference = p_partner
         AND b.enabled
         AND b.environment = p_environment
         AND w.environment = p_environment
         AND j.status = 'pending'
         AND w.stage IN ('booked', 'approval_required', 'reconciliation_required')
         AND (
           w.stage = 'reconciliation_required'
           OR (
             j.attempts >= 12
             AND j.next_retry_at <= pg_catalog.now()
             AND NOT EXISTS (
               SELECT 1 FROM oxygen_private.commands active
               WHERE active.workflow_id = w.id
                 AND active.status = 'executing'
             )
           )
         )
      RETURNING j.command_id
    )
    UPDATE oxygen_private.commands c
       SET status = 'failed',
           completed_at = pg_catalog.clock_timestamp()
      FROM swept s
     WHERE c.id = s.command_id
       AND c.status = 'queued'
       AND c.started_at IS NULL
       AND c.command->>'action' = 'cancel_booking';

    v_claim_attempt := 0;
    LOOP
      v_claim_attempt := v_claim_attempt + 1;
      EXIT WHEN v_claim_attempt > 5;

      SELECT w.id, w.order_id, w.version, c.id AS current_command_id, c.status AS current_command_status
        INTO v_candidate
        FROM oxygen_private.booking_cancellation_jobs j
        JOIN public.oxygen_workflows w ON w.id = j.workflow_id
        JOIN oxygen_private.runtime_bindings b ON b.merchant_id = w.merchant_id
        JOIN public.orders o ON o.id = w.order_id AND o.merchant_id = w.merchant_id
        LEFT JOIN oxygen_private.commands c
          ON c.id = j.command_id
         AND c.workflow_id = w.id
         AND c.command->>'action' = 'cancel_booking'
         AND c.expected_version = w.version
         AND c.status = 'queued'
       WHERE b.worker_user_id = (SELECT auth.uid())
         AND b.partner_reference = p_partner
         AND b.enabled
         AND b.environment = p_environment
         AND w.environment = p_environment
         AND (v_filter_order_id IS NULL OR w.order_id = v_filter_order_id)
         AND j.status = 'pending'
         AND j.attempts < 12
         AND j.next_retry_at <= pg_catalog.now()
         AND w.stage IN ('booked', 'approval_required')
         AND o.cancelled_at IS NOT NULL
         AND o.cancelled_by IN ('customer', 'merchant')
         AND o.payment_method = 'oxygen'
         AND COALESCE(NULLIF(pg_catalog.lower(pg_catalog.btrim(o.payment_status)), ''), 'unpaid') IN ('unpaid', 'pending')
         AND NOT EXISTS (SELECT 1 FROM oxygen_private.payment_recovery pr WHERE pr.workflow_id = w.id)
         AND NOT EXISTS (SELECT 1 FROM oxygen_private.general_activations ga WHERE ga.workflow_id = w.id)
         AND NOT EXISTS (
           SELECT 1 FROM oxygen_private.provider_states ps
           WHERE ps.workflow_id = w.id AND COALESCE(ps.state->>'paymentComplete', '') = 'true'
         )
         AND NOT EXISTS (
           SELECT 1 FROM oxygen_private.commands active
           WHERE active.workflow_id = w.id
             AND active.status IN ('queued', 'executing', 'indeterminate')
             AND active.id IS DISTINCT FROM c.id
         )
       ORDER BY j.next_retry_at, w.id
       LIMIT 1
       FOR UPDATE OF j, w SKIP LOCKED;

      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      IF v_candidate.current_command_status IS DISTINCT FROM 'queued' THEN
        v_new_key := extensions.gen_random_uuid();
        UPDATE oxygen_private.booking_cancellation_jobs
           SET claim_key = v_new_key
         WHERE workflow_id = v_candidate.id;

        BEGIN
          v_queued := oxygen_private.runtime(
            'reconcile',
            v_candidate.id,
            jsonb_build_object(
              'version', v_candidate.version,
              'idempotencyKey', v_new_key,
              'command', jsonb_build_object('action', 'cancel_booking')
            )
          );
        EXCEPTION WHEN OTHERS THEN
          -- Never let a poison workflow rollback its retry bookkeeping and
          -- head-of-line block healthy booking releases behind it.
          v_poison_error := pg_catalog.left(NULLIF(pg_catalog.btrim(SQLERRM), ''), 240);
          UPDATE oxygen_private.booking_cancellation_jobs j
             SET claim_key = NULL,
                 attempts = j.attempts + 1,
                 status = CASE WHEN j.attempts + 1 >= 12 THEN 'exhausted' ELSE 'pending' END,
                 next_retry_at = pg_catalog.now() + pg_catalog.make_interval(mins => LEAST(60, 5 * (1 << LEAST(j.attempts, 4)))),
                 last_error = COALESCE(v_poison_error, 'booking_cancellation_claim_poisoned'),
                 updated_at = pg_catalog.now()
           WHERE j.workflow_id = v_candidate.id;
          CONTINUE;
        END;
      ELSE
        v_queued := jsonb_build_object('commandId', v_candidate.current_command_id, 'status', 'queued');
      END IF;

      UPDATE oxygen_private.booking_cancellation_jobs
         SET claim_key = NULL,
             attempts = attempts + 1,
             command_id = (v_queued->>'commandId')::uuid,
             next_retry_at = pg_catalog.now() + pg_catalog.make_interval(mins => LEAST(60, 5 * (1 << LEAST(attempts, 4)))),
             updated_at = pg_catalog.now()
       WHERE workflow_id = v_candidate.id;

      RETURN v_queued || jsonb_build_object(
        'workflowId', v_candidate.id,
        'orderId', v_candidate.order_id,
        'version', v_candidate.version
      );
    END LOOP;

    RETURN NULL;
  ELSIF p_operation = 'finish' THEN
    v_workflow_id := NULLIF(pg_catalog.btrim(p_payload->>'workflowId'), '')::uuid;
    v_outcome := p_payload->>'outcome';
    v_error := pg_catalog.left(NULLIF(pg_catalog.btrim(p_payload->>'error'), ''), 240);
    v_reconcile_required := coalesce((p_payload->>'reconciliationRequired')::boolean, false);
    v_funded := coalesce((p_payload->>'funded')::boolean, false);
    v_setup_complete := coalesce((p_payload->>'setupComplete')::boolean, false);
    IF v_workflow_id IS NULL OR v_outcome IS NULL OR v_outcome NOT IN ('completed', 'failed') THEN
      RAISE EXCEPTION 'Invalid booking cancellation status' USING ERRCODE = '22023';
    END IF;

    -- Lock workflow before job to preserve oxygen_workflows -> jobs -> commands order.
    SELECT w.id, w.stage, w.version, j.command_id, j.status AS job_status, j.attempts
      INTO v_candidate
      FROM public.oxygen_workflows w
      JOIN oxygen_private.runtime_bindings b ON b.merchant_id = w.merchant_id
      JOIN oxygen_private.booking_cancellation_jobs j ON j.workflow_id = w.id
     WHERE w.id = v_workflow_id
       AND (
         j.status = 'pending'
         OR (
           v_outcome = 'failed'
           AND v_reconcile_required
           AND j.status = 'exhausted'
           AND w.stage = 'reconciliation_required'
         )
       )
       AND b.worker_user_id = (SELECT auth.uid())
       AND b.partner_reference = p_partner
       AND b.environment = p_environment
       AND b.enabled
       AND w.environment = p_environment
     FOR UPDATE OF w, j;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('recorded', false);
    END IF;

    v_job_command_id := v_candidate.command_id;

    IF v_candidate.job_status = 'pending' THEN
      v_exhausted_by_attempts :=
        v_outcome = 'failed'
        AND NOT v_reconcile_required
        AND v_candidate.attempts >= 12;

      UPDATE oxygen_private.booking_cancellation_jobs j
         SET status = CASE
               WHEN v_outcome = 'completed' THEN 'completed'
               WHEN v_reconcile_required OR j.attempts >= 12 THEN 'exhausted'
               ELSE 'pending'
             END,
             claim_key = NULL,
             completed_at = CASE
               WHEN v_outcome = 'completed' THEN COALESCE(j.completed_at, pg_catalog.now())
               ELSE j.completed_at
             END,
             last_error = CASE WHEN v_outcome = 'completed' THEN NULL ELSE v_error END,
             updated_at = pg_catalog.now()
       WHERE j.workflow_id = v_workflow_id
         AND j.status = 'pending';

      v_recorded := FOUND;
    ELSE
      v_job_exhausted_reconcile := true;
    END IF;

    -- Retire any active cancel_booking command and persist durable reconciliation
    -- atomically on either explicit reconciliation_required OR attempt exhaustion.
    IF (v_recorded OR v_job_exhausted_reconcile)
       AND v_outcome = 'failed'
       AND (v_reconcile_required OR v_exhausted_by_attempts) THEN
      IF v_job_command_id IS NOT NULL THEN
        SELECT c.status
          INTO v_cmd_status
          FROM oxygen_private.commands c
         WHERE c.id = v_job_command_id
         FOR UPDATE;
        IF v_cmd_status = 'executing' THEN
          PERFORM oxygen_private.record_command(
            v_job_command_id,
            'indeterminate',
            'reconciliation_required'
          );
          v_retired_cmd := true;
        ELSIF v_cmd_status = 'queued' THEN
          UPDATE oxygen_private.commands
             SET status = 'failed',
                 completed_at = pg_catalog.now()
           WHERE id = v_job_command_id;
          v_retired_cmd := true;
        END IF;
      END IF;

      SELECT stage, version
        INTO v_candidate
        FROM public.oxygen_workflows
       WHERE id = v_workflow_id;
      IF v_candidate.stage IN ('booked', 'approval_required') THEN
        UPDATE public.oxygen_workflows
           SET stage = 'reconciliation_required',
               version = v_candidate.version + 1,
               updated_at = pg_catalog.now()
         WHERE id = v_workflow_id;

        INSERT INTO oxygen_private.history (workflow_id, command_id, stage, version)
        VALUES (v_workflow_id, NULL, 'reconciliation_required', v_candidate.version + 1);
      END IF;

      IF v_funded THEN
        PERFORM oxygen_private.record_funded_cancellation_reconciliation(
          v_workflow_id,
          v_setup_complete,
          NULLIF(pg_catalog.btrim(p_payload->>'bookingReference'), '')
        );
        v_reconcile_recorded := true;
      ELSE
        PERFORM oxygen_private.record_unreleased_booking_reconciliation(
          v_workflow_id,
          v_exhausted_by_attempts
        );
        v_reconcile_recorded := true;
      END IF;
    END IF;

    RETURN jsonb_build_object('recorded', v_recorded OR v_retired_cmd OR v_reconcile_recorded);
  ELSIF p_operation = 'record_failure' THEN
    v_workflow_id := NULLIF(pg_catalog.btrim(p_payload->>'workflowId'), '')::uuid;
    v_error := pg_catalog.left(NULLIF(pg_catalog.btrim(p_payload->>'error'), ''), 240);
    IF v_workflow_id IS NULL THEN
      RAISE EXCEPTION 'Invalid booking cancellation failure payload' USING ERRCODE = '22023';
    END IF;

    UPDATE oxygen_private.booking_cancellation_jobs j
       SET last_error = COALESCE(v_error, j.last_error),
           next_retry_at = pg_catalog.now(),
           updated_at = pg_catalog.now()
      FROM public.oxygen_workflows w
      JOIN oxygen_private.runtime_bindings b ON b.merchant_id = w.merchant_id
     WHERE j.workflow_id = v_workflow_id
       AND w.id = j.workflow_id
       AND j.status = 'pending'
       AND b.worker_user_id = (SELECT auth.uid())
       AND b.partner_reference = p_partner
       AND b.environment = p_environment
       AND b.enabled
       AND w.environment = p_environment;

    RETURN jsonb_build_object('recorded', FOUND);
  ELSIF p_operation = 'record_precheck' THEN
    v_workflow_id := NULLIF(pg_catalog.btrim(p_payload->>'workflowId'), '')::uuid;
    v_workflow_version := NULLIF(pg_catalog.btrim(p_payload->>'workflowVersion'), '')::integer;
    v_booking_ref := NULLIF(pg_catalog.btrim(p_payload->>'bookingReference'), '');
    IF v_workflow_id IS NULL OR v_workflow_version IS NULL OR v_booking_ref IS NULL THEN
      RAISE EXCEPTION 'Invalid booking precheck payload' USING ERRCODE = '22023';
    END IF;

    BEGIN
      v_observed_at := NULLIF(pg_catalog.btrim(p_payload->>'observedAt'), '')::timestamptz;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
      RAISE EXCEPTION 'Invalid booking precheck payload' USING ERRCODE = '22023';
    END;

    SELECT w.*
      INTO v_candidate
      FROM public.oxygen_workflows w
      JOIN public.orders o ON o.id = w.order_id
      JOIN oxygen_private.runtime_bindings b ON b.merchant_id = w.merchant_id
      JOIN oxygen_private.provider_states s ON s.workflow_id = w.id
     WHERE w.id = v_workflow_id
       AND w.version = v_workflow_version
       AND b.worker_user_id = (SELECT auth.uid())
       AND b.partner_reference = p_partner
       AND b.environment = p_environment
       AND b.enabled
       AND w.environment = p_environment
       AND w.stage IN ('booked', 'approval_required')
       AND o.cancelled_at IS NULL
       AND o.payment_method = 'oxygen'
       AND COALESCE(NULLIF(pg_catalog.lower(pg_catalog.btrim(o.payment_status::text)), ''), 'unpaid') IN ('unpaid', 'pending')
       AND NULLIF(pg_catalog.btrim(s.state->>'bookingReference'), '') = v_booking_ref
       AND COALESCE(s.state->>'paymentComplete', '') <> 'true'
       AND NOT EXISTS (
         SELECT 1 FROM oxygen_private.commands c
         WHERE c.workflow_id = w.id
           AND c.status IN ('queued', 'executing', 'indeterminate')
       )
       AND NOT EXISTS (
         SELECT 1 FROM oxygen_private.payment_recovery pr
         WHERE pr.workflow_id = w.id
       )
       AND NOT EXISTS (
         SELECT 1 FROM oxygen_private.general_activations ga
         WHERE ga.workflow_id = w.id
       )
     FOR UPDATE OF w;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('recorded', false);
    END IF;

    v_now := pg_catalog.clock_timestamp();
    v_observed_at := LEAST(COALESCE(v_observed_at, v_now), v_now);
    v_expires_at := v_observed_at + interval '30 seconds';
    IF v_expires_at <= v_now THEN
      RETURN jsonb_build_object('recorded', false, 'reason', 'expired');
    END IF;

    INSERT INTO oxygen_private.precheck_verifications (
      workflow_id,
      workflow_version,
      booking_reference,
      verified_at,
      expires_at
    ) VALUES (
      v_workflow_id,
      v_workflow_version,
      v_booking_ref,
      v_observed_at,
      v_expires_at
    )
    ON CONFLICT (workflow_id) DO UPDATE
      SET workflow_version = EXCLUDED.workflow_version,
          booking_reference = EXCLUDED.booking_reference,
          verified_at = EXCLUDED.verified_at,
          expires_at = EXCLUDED.expires_at
      WHERE oxygen_private.precheck_verifications.workflow_version IS DISTINCT FROM EXCLUDED.workflow_version
         OR oxygen_private.precheck_verifications.booking_reference IS DISTINCT FROM EXCLUDED.booking_reference
         OR EXCLUDED.verified_at >= oxygen_private.precheck_verifications.verified_at;

    RETURN jsonb_build_object('recorded', true);
  ELSIF p_operation = 'flag_paid_booking' THEN
    v_workflow_id := NULLIF(pg_catalog.btrim(p_payload->>'workflowId'), '')::uuid;
    IF v_workflow_id IS NULL THEN
      RAISE EXCEPTION 'Invalid paid booking reconciliation payload' USING ERRCODE = '22023';
    END IF;

    SELECT w.* INTO v_candidate
      FROM public.oxygen_workflows w
      JOIN oxygen_private.runtime_bindings b ON b.merchant_id = w.merchant_id
     WHERE w.id = v_workflow_id
       AND b.worker_user_id = (SELECT auth.uid())
       AND b.partner_reference = p_partner
       AND b.environment = p_environment
       AND b.enabled
       AND w.environment = p_environment
       AND w.stage IN ('booked', 'approval_required', 'reconciliation_required')
     FOR UPDATE OF w;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('recorded', false);
    END IF;

    PERFORM oxygen_private.record_funded_cancellation_reconciliation(
      v_workflow_id,
      COALESCE((p_payload->>'setupComplete')::boolean, false),
      NULLIF(pg_catalog.btrim(p_payload->>'bookingReference'), '')
    );

    RETURN jsonb_build_object('recorded', true);
  END IF;

  RAISE EXCEPTION 'Unsupported booking cancellation operation' USING ERRCODE = '22023';
END;
$$;

ALTER FUNCTION public.oxygen_booking_cancellation_background(text, text, text, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.oxygen_booking_cancellation_background(text, text, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.oxygen_booking_cancellation_background(text, text, text, jsonb)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_order_as_customer(
  p_order_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_order public.orders%ROWTYPE;
  v_oxygen_workflow public.oxygen_workflows%ROWTYPE;
  v_reason text;
  v_wallet_reversed numeric := 0;
  v_savings_reversed numeric := 0;
  v_has_external_refund boolean := false;
  v_refund_mode text := NULL;
BEGIN
  v_reason := NULLIF(pg_catalog.btrim(p_reason), '');
  IF v_reason IS NOT NULL AND pg_catalog.char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'reason_too_long' USING ERRCODE = '22001';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_order_payment:' || p_order_id::text, 0)
  );

  -- Match oxygen_private.runtime lock order (oxygen_workflows -> orders)
  -- when an Oxygen workflow exists for an owned order to prevent lock inversion.
  SELECT w.* INTO v_oxygen_workflow
  FROM public.oxygen_workflows w
  JOIN public.orders o ON o.id = w.order_id
  JOIN public.customers c ON c.id = o.customer_id
  WHERE w.order_id = p_order_id
    AND c.user_id = (SELECT auth.uid())
  FOR UPDATE OF w;

  SELECT o.* INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
    AND o.customer_id IN (
      SELECT c.id FROM public.customers c
      WHERE c.user_id = (SELECT auth.uid())
    )
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- Idempotent: already cancelled -> no-op, do not re-restock or double-refund.
  IF v_order.shipping_status IN ('cancelled', 'canceled')
     OR v_order.cancelled_at IS NOT NULL THEN
    RETURN false;
  END IF;

  IF NOT private.order_customer_cancellable(p_order_id) THEN
    RAISE EXCEPTION 'order_not_cancellable' USING ERRCODE = 'P0001';
  END IF;

  IF v_order.payment_method = 'oxygen'
     AND v_oxygen_workflow.id IS NOT NULL
     AND v_oxygen_workflow.stage IN ('booked', 'approval_required') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM oxygen_private.precheck_verifications pv
      WHERE pv.workflow_id = v_oxygen_workflow.id
        AND pv.workflow_version = v_oxygen_workflow.version
        AND pv.expires_at >= pg_catalog.clock_timestamp()
    ) THEN
      RAISE EXCEPTION 'order_not_cancellable' USING ERRCODE = 'P0001';
    END IF;
    DELETE FROM oxygen_private.precheck_verifications
    WHERE workflow_id = v_oxygen_workflow.id;
  END IF;

  PERFORM private.transition_verified_abandoned_captures_for_cancel(
    p_order_id, v_order.merchant_id
  );

  v_has_external_refund := private.order_has_external_refundable_payment(
    p_order_id, v_order.merchant_id
  );
  IF v_has_external_refund THEN
    v_refund_mode := 'automatic';
  ELSE
    v_refund_mode := COALESCE(v_order.cancellation_refund_mode, 'manual');
  END IF;

  IF v_order.payment_method = 'oxygen'
     AND v_oxygen_workflow.id IS NOT NULL
     AND v_oxygen_workflow.stage IN ('booked', 'approval_required') THEN
    PERFORM pg_catalog.set_config(
      'baci.oxygen_customer_booking_release',
      p_order_id::text,
      true
    );
  END IF;

  UPDATE public.orders o
  SET shipping_status = 'cancelled',
      cancelled_at = pg_catalog.now(),
      cancellation_reason = v_reason,
      cancelled_by = 'customer',
      cancellation_refund_mode = v_refund_mode,
      updated_at = pg_catalog.now()
  WHERE o.id = p_order_id;

  PERFORM pg_catalog.set_config(
    'baci.oxygen_customer_booking_release',
    '',
    true
  );

  IF v_order.payment_method = 'oxygen'
     AND v_oxygen_workflow.id IS NOT NULL
     AND v_oxygen_workflow.stage IN ('booked', 'approval_required') THEN
    INSERT INTO oxygen_private.booking_cancellation_jobs (
      workflow_id, order_id, merchant_id, status, attempts, claim_key,
      command_id, next_retry_at, last_error, completed_at, updated_at
    ) VALUES (
      v_oxygen_workflow.id, p_order_id, v_order.merchant_id, 'pending', 0,
      NULL, NULL, pg_catalog.now(), NULL, NULL, pg_catalog.now()
    )
    ON CONFLICT (workflow_id) DO UPDATE
      SET order_id = EXCLUDED.order_id,
          merchant_id = EXCLUDED.merchant_id,
          status = 'pending',
          attempts = 0,
          claim_key = NULL,
          command_id = NULL,
          next_retry_at = pg_catalog.now(),
          last_error = NULL,
          completed_at = NULL,
          updated_at = pg_catalog.now();
  END IF;

  UPDATE public.order_payment_accounts a
  SET expires_at = pg_catalog.now()
  WHERE a.order_id = p_order_id
    AND (a.expires_at IS NULL OR a.expires_at > pg_catalog.now());

  UPDATE public.order_wallet_funding_intents i
  SET status = 'cancelled', updated_at = pg_catalog.now()
  WHERE i.order_id = p_order_id
    AND i.status NOT IN ('completed', 'cancelled', 'expired', 'failed');

  SELECT COALESCE(sum(reversed_amount), 0)
    INTO v_wallet_reversed
    FROM public.reverse_wallet_redemption(
      p_order_id, COALESCE(v_reason, 'Order cancelled'), v_order.merchant_id
    );

  v_savings_reversed := private.reverse_savings_redemption_for_order_internal(
    p_order_id,
    v_order.merchant_id,
    COALESCE(v_actor, v_order.customer_id),
    'customer',
    COALESCE(v_reason, 'Order cancelled')
  );

  PERFORM private.restock_order_items(p_order_id);
  PERFORM private.release_order_inventory_units_internal(
    v_order.merchant_id, p_order_id, 'available'
  );

  INSERT INTO public.order_audit_events (
    merchant_id, order_id, actor_user_id, action, change_category,
    changed_fields, before_snapshot, after_snapshot, metadata
  ) VALUES (
    v_order.merchant_id,
    p_order_id,
    COALESCE(v_actor, v_order.customer_id, p_order_id),
    'order.update',
    'customer_visible',
    ARRAY[
      'shipping_status', 'cancelled_at', 'cancellation_reason',
      'cancelled_by', 'cancellation_refund_mode'
    ],
    jsonb_build_object(
      'shipping_status', v_order.shipping_status,
      'cancelled_at', v_order.cancelled_at,
      'cancellation_reason', v_order.cancellation_reason,
      'cancelled_by', v_order.cancelled_by,
      'cancellation_refund_mode', v_order.cancellation_refund_mode
    ),
    jsonb_build_object(
      'shipping_status', 'cancelled',
      'cancelled_at', pg_catalog.now(),
      'cancellation_reason', v_reason,
      'cancelled_by', 'customer',
      'cancellation_refund_mode', v_refund_mode
    ),
    jsonb_build_object(
      'operation', 'customer_order_cancellation',
      'wallet_reversed', v_wallet_reversed,
      'savings_reversed', v_savings_reversed,
      'refund_mode', v_refund_mode
    )
  );

  PERFORM private.enqueue_order_cancellation_side_effects(
    p_order_id, v_order.merchant_id, v_refund_mode, true
  );

  RETURN true;
END;
$$;

ALTER FUNCTION public.cancel_order_as_customer(uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.cancel_order_as_customer(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role, postgres;
GRANT EXECUTE ON FUNCTION public.cancel_order_as_customer(uuid, text)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_uba_redvault_order_as_customer(
  p_order_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_order public.orders%ROWTYPE;
  v_reason text;
  v_wallet_reversed numeric := 0;
  v_savings_reversed numeric := 0;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'forbidden: cancel_uba_redvault_order_as_customer requires authenticated';
  END IF;
  v_reason := NULLIF(pg_catalog.btrim(p_reason), '');
  IF v_reason IS NOT NULL AND pg_catalog.char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'reason_too_long' USING ERRCODE = '22001';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_order_payment:' || p_order_id::text, 0)
  );

  SELECT o.* INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
    AND o.customer_id IN (
      SELECT c.id FROM public.customers c
      WHERE c.user_id = (SELECT auth.uid())
    )
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_order.shipping_status IN ('cancelled', 'canceled')
     OR v_order.cancelled_at IS NOT NULL THEN
    RETURN false;
  END IF;

  IF v_order.payment_method IS DISTINCT FROM 'uba_redvault' THEN
    RAISE EXCEPTION 'order_not_cancellable' USING ERRCODE = 'P0001';
  END IF;

  IF v_order.payment_status = 'unpaid' AND (
    EXISTS (
      SELECT 1 FROM private.uba_redvault_payment_attempts AS attempt
      WHERE attempt.order_id = p_order_id
        AND attempt.state IN (
          'initializing', 'indeterminate', 'initialized',
          'captured_held', 'capture_evidence_review', 'approved'
        )
    )
    OR EXISTS (
      SELECT 1 FROM private.uba_redvault_refunds AS refund
      JOIN private.uba_redvault_payment_attempts AS attempt
        ON attempt.id = refund.attempt_id
      WHERE attempt.order_id = p_order_id
        AND refund.state IN (
          'pending', 'processing', 'needs_reconciliation', 'processed'
        )
    )
  ) THEN
    RAISE EXCEPTION 'redvault_customer_cancel_active' USING ERRCODE = 'P0001';
  END IF;

  IF NOT private.order_customer_cancellable(p_order_id) THEN
    RAISE EXCEPTION 'order_not_cancellable' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO private.uba_redvault_write_context VALUES (pg_catalog.txid_current())
  ON CONFLICT DO NOTHING;

  UPDATE public.orders o
  SET payment_status = 'cancelled',
      shipping_status = 'cancelled',
      cancelled_at = pg_catalog.now(),
      cancellation_reason = v_reason,
      cancelled_by = 'customer',
      cancellation_refund_mode = COALESCE(v_order.cancellation_refund_mode, 'manual'),
      updated_at = pg_catalog.now()
  WHERE o.id = p_order_id;

  UPDATE public.order_payment_accounts a
  SET expires_at = pg_catalog.now()
  WHERE a.order_id = p_order_id
    AND (a.expires_at IS NULL OR a.expires_at > pg_catalog.now());

  UPDATE public.order_wallet_funding_intents i
  SET status = 'cancelled', updated_at = pg_catalog.now()
  WHERE i.order_id = p_order_id
    AND i.status NOT IN ('completed', 'cancelled', 'expired', 'failed');

  SELECT COALESCE(sum(reversed_amount), 0)
    INTO v_wallet_reversed
    FROM public.reverse_wallet_redemption(
      p_order_id, COALESCE(v_reason, 'Order cancelled'), v_order.merchant_id
    );

  v_savings_reversed := private.reverse_savings_redemption_for_order_internal(
    p_order_id,
    v_order.merchant_id,
    COALESCE(v_actor, v_order.customer_id),
    'customer',
    COALESCE(v_reason, 'Order cancelled')
  );

  -- Quantity-managed stock restocks on REDVAULT cancellation: serialized units
  -- were released by the payment_status = 'cancelled' transition trigger.
  PERFORM private.restock_order_items_excluding_serialized(p_order_id);

  INSERT INTO public.order_audit_events (
    merchant_id, order_id, actor_user_id, action, change_category,
    changed_fields, before_snapshot, after_snapshot, metadata
  ) VALUES (
    v_order.merchant_id,
    p_order_id,
    COALESCE(v_actor, v_order.customer_id, p_order_id),
    'order.update',
    'customer_visible',
    ARRAY['payment_status', 'shipping_status', 'cancelled_at', 'cancellation_reason', 'cancelled_by', 'cancellation_refund_mode'],
    jsonb_build_object(
      'payment_status', v_order.payment_status,
      'shipping_status', v_order.shipping_status,
      'cancelled_at', v_order.cancelled_at,
      'cancellation_reason', v_order.cancellation_reason,
      'cancelled_by', v_order.cancelled_by,
      'cancellation_refund_mode', v_order.cancellation_refund_mode
    ),
    jsonb_build_object(
      'payment_status', 'cancelled',
      'shipping_status', 'cancelled',
      'cancelled_at', pg_catalog.now(),
      'cancellation_reason', v_reason,
      'cancelled_by', 'customer',
      'cancellation_refund_mode', COALESCE(v_order.cancellation_refund_mode, 'manual')
    ),
    jsonb_build_object(
      'operation', 'redvault_customer_order_cancellation',
      'wallet_reversed', v_wallet_reversed,
      'savings_reversed', v_savings_reversed,
      'refund_mode', COALESCE(v_order.cancellation_refund_mode, 'manual')
    )
  );

  PERFORM private.enqueue_order_cancellation_side_effects(
    p_order_id, v_order.merchant_id, 'manual', true
  );

  DELETE FROM private.uba_redvault_write_context
  WHERE transaction_id = pg_catalog.txid_current();

  RETURN true;
END;
$$;

ALTER FUNCTION public.cancel_uba_redvault_order_as_customer(uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.cancel_uba_redvault_order_as_customer(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role, postgres;
GRANT EXECUTE ON FUNCTION public.cancel_uba_redvault_order_as_customer(uuid, text)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_storefront_order_as_guest(
  p_order_id uuid,
  p_tracking_token text,
  p_reason text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_oxygen_workflow public.oxygen_workflows%ROWTYPE;
  v_reason text;
  v_wallet_reversed numeric := 0;
  v_savings_reversed numeric := 0;
  v_has_external_refund boolean := false;
  v_refund_mode text := NULL;
BEGIN
  v_reason := NULLIF(pg_catalog.btrim(p_reason), '');
  IF v_reason IS NOT NULL AND pg_catalog.char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'reason_too_long' USING ERRCODE = '22001';
  END IF;
  IF p_order_id IS NULL OR NULLIF(pg_catalog.btrim(p_tracking_token), '') IS NULL THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_order_payment:' || p_order_id::text, 0)
  );

  -- Match oxygen_private.runtime lock order (oxygen_workflows -> orders)
  -- when a guest Oxygen workflow exists to avoid lock-order inversion.
  SELECT w.* INTO v_oxygen_workflow
  FROM public.oxygen_workflows w
  JOIN public.orders o ON o.id = w.order_id
  JOIN public.customers c ON c.id = o.customer_id
  WHERE w.order_id = p_order_id
    AND o.tracking_token = p_tracking_token
    AND c.user_id IS NULL
  FOR UPDATE OF w;

  SELECT o.* INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
    AND o.tracking_token = p_tracking_token
    AND o.customer_id IN (
      SELECT c.id FROM public.customers c
      WHERE c.user_id IS NULL
    )
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_order.shipping_status IN ('cancelled', 'canceled')
     OR v_order.cancelled_at IS NOT NULL THEN
    RETURN false;
  END IF;

  IF v_order.payment_method = 'uba_redvault' THEN
    IF v_order.payment_status = 'unpaid' AND (
      EXISTS (
        SELECT 1 FROM private.uba_redvault_payment_attempts AS attempt
        WHERE attempt.order_id = p_order_id
          AND attempt.state IN (
            'initializing', 'indeterminate', 'initialized',
            'captured_held', 'capture_evidence_review', 'approved'
          )
      )
      OR EXISTS (
        SELECT 1 FROM private.uba_redvault_refunds AS refund
        JOIN private.uba_redvault_payment_attempts AS attempt
          ON attempt.id = refund.attempt_id
        WHERE attempt.order_id = p_order_id
          AND refund.state IN (
            'pending', 'processing', 'needs_reconciliation', 'processed'
          )
      )
    ) THEN
      RAISE EXCEPTION 'redvault_guest_cancel_active' USING ERRCODE = 'P0001';
    END IF;

    IF NOT private.order_customer_cancellable(p_order_id) THEN
      RAISE EXCEPTION 'order_not_cancellable' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO private.uba_redvault_write_context VALUES (pg_catalog.txid_current())
    ON CONFLICT DO NOTHING;

    UPDATE public.orders o
    SET payment_status = 'cancelled',
        shipping_status = 'cancelled',
        cancelled_at = pg_catalog.now(),
        cancellation_reason = v_reason,
        cancelled_by = 'customer',
        cancellation_refund_mode = COALESCE(v_order.cancellation_refund_mode, 'manual'),
        updated_at = pg_catalog.now()
    WHERE o.id = p_order_id;

    UPDATE public.order_payment_accounts a
    SET expires_at = pg_catalog.now()
    WHERE a.order_id = p_order_id
      AND (a.expires_at IS NULL OR a.expires_at > pg_catalog.now());

    UPDATE public.order_wallet_funding_intents i
    SET status = 'cancelled', updated_at = pg_catalog.now()
    WHERE i.order_id = p_order_id
      AND i.status NOT IN ('completed', 'cancelled', 'expired', 'failed');

    SELECT COALESCE(sum(reversed_amount), 0)
      INTO v_wallet_reversed
      FROM public.reverse_wallet_redemption(
        p_order_id, COALESCE(v_reason, 'Order cancelled'), v_order.merchant_id
      );

    v_savings_reversed := private.reverse_savings_redemption_for_order_internal(
      p_order_id,
      v_order.merchant_id,
      COALESCE(v_order.customer_id, p_order_id),
      'customer',
      COALESCE(v_reason, 'Order cancelled')
    );

    PERFORM private.restock_order_items_excluding_serialized(p_order_id);

    INSERT INTO public.order_audit_events (
      merchant_id, order_id, actor_user_id, action, change_category,
      changed_fields, before_snapshot, after_snapshot, metadata
    ) VALUES (
      v_order.merchant_id,
      p_order_id,
      COALESCE(v_order.customer_id, p_order_id),
      'order.update',
      'customer_visible',
      ARRAY['payment_status', 'shipping_status', 'cancelled_at', 'cancellation_reason', 'cancelled_by', 'cancellation_refund_mode'],
      jsonb_build_object(
        'payment_status', v_order.payment_status,
        'shipping_status', v_order.shipping_status,
        'cancelled_at', v_order.cancelled_at,
        'cancellation_reason', v_order.cancellation_reason,
        'cancelled_by', v_order.cancelled_by,
        'cancellation_refund_mode', v_order.cancellation_refund_mode
      ),
      jsonb_build_object(
        'payment_status', 'cancelled',
        'shipping_status', 'cancelled',
        'cancelled_at', pg_catalog.now(),
        'cancellation_reason', v_reason,
        'cancelled_by', 'customer',
        'cancellation_refund_mode', COALESCE(v_order.cancellation_refund_mode, 'manual')
      ),
      jsonb_build_object(
        'operation', 'redvault_guest_order_cancellation',
        'actor_kind', 'guest_tracking_token',
        'wallet_reversed', v_wallet_reversed,
        'savings_reversed', v_savings_reversed,
        'refund_mode', COALESCE(v_order.cancellation_refund_mode, 'manual')
      )
    );

    PERFORM private.enqueue_order_cancellation_side_effects(
      p_order_id, v_order.merchant_id, 'manual', true
    );

    DELETE FROM private.uba_redvault_write_context
    WHERE transaction_id = pg_catalog.txid_current();

    RETURN true;
  END IF;

  IF NOT private.order_customer_cancellable(p_order_id) THEN
    RAISE EXCEPTION 'order_not_cancellable' USING ERRCODE = 'P0001';
  END IF;

  IF v_order.payment_method = 'oxygen'
     AND v_oxygen_workflow.id IS NOT NULL
     AND v_oxygen_workflow.stage IN ('booked', 'approval_required') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM oxygen_private.precheck_verifications pv
      WHERE pv.workflow_id = v_oxygen_workflow.id
        AND pv.workflow_version = v_oxygen_workflow.version
        AND pv.expires_at >= pg_catalog.clock_timestamp()
    ) THEN
      RAISE EXCEPTION 'order_not_cancellable' USING ERRCODE = 'P0001';
    END IF;
    DELETE FROM oxygen_private.precheck_verifications
    WHERE workflow_id = v_oxygen_workflow.id;
  END IF;

  PERFORM private.transition_verified_abandoned_captures_for_cancel(
    p_order_id, v_order.merchant_id
  );

  v_has_external_refund := private.order_has_external_refundable_payment(
    p_order_id, v_order.merchant_id
  );
  IF v_has_external_refund THEN
    v_refund_mode := 'automatic';
  ELSE
    v_refund_mode := COALESCE(v_order.cancellation_refund_mode, 'manual');
  END IF;

  IF v_order.payment_method = 'oxygen'
     AND v_oxygen_workflow.id IS NOT NULL
     AND v_oxygen_workflow.stage IN ('booked', 'approval_required') THEN
    PERFORM pg_catalog.set_config(
      'baci.oxygen_customer_booking_release',
      p_order_id::text,
      true
    );
  END IF;

  UPDATE public.orders o
  SET shipping_status = 'cancelled',
      cancelled_at = pg_catalog.now(),
      cancellation_reason = v_reason,
      cancelled_by = 'customer',
      cancellation_refund_mode = v_refund_mode,
      updated_at = pg_catalog.now()
  WHERE o.id = p_order_id;

  PERFORM pg_catalog.set_config(
    'baci.oxygen_customer_booking_release',
    '',
    true
  );

  IF v_order.payment_method = 'oxygen'
     AND v_oxygen_workflow.id IS NOT NULL
     AND v_oxygen_workflow.stage IN ('booked', 'approval_required') THEN
    INSERT INTO oxygen_private.booking_cancellation_jobs (
      workflow_id, order_id, merchant_id, status, attempts, claim_key,
      command_id, next_retry_at, last_error, completed_at, updated_at
    ) VALUES (
      v_oxygen_workflow.id, p_order_id, v_order.merchant_id, 'pending', 0,
      NULL, NULL, pg_catalog.now(), NULL, NULL, pg_catalog.now()
    )
    ON CONFLICT (workflow_id) DO UPDATE
      SET order_id = EXCLUDED.order_id,
          merchant_id = EXCLUDED.merchant_id,
          status = 'pending',
          attempts = 0,
          claim_key = NULL,
          command_id = NULL,
          next_retry_at = pg_catalog.now(),
          last_error = NULL,
          completed_at = NULL,
          updated_at = pg_catalog.now();
  END IF;

  UPDATE public.order_payment_accounts a
  SET expires_at = pg_catalog.now()
  WHERE a.order_id = p_order_id
    AND (a.expires_at IS NULL OR a.expires_at > pg_catalog.now());

  UPDATE public.order_wallet_funding_intents i
  SET status = 'cancelled', updated_at = pg_catalog.now()
  WHERE i.order_id = p_order_id
    AND i.status NOT IN ('completed', 'cancelled', 'expired', 'failed');

  SELECT COALESCE(sum(reversed_amount), 0)
    INTO v_wallet_reversed
    FROM public.reverse_wallet_redemption(
      p_order_id, COALESCE(v_reason, 'Order cancelled'), v_order.merchant_id
    );

  v_savings_reversed := private.reverse_savings_redemption_for_order_internal(
    p_order_id,
    v_order.merchant_id,
    v_order.customer_id,
    'customer',
    COALESCE(v_reason, 'Order cancelled')
  );

  PERFORM private.restock_order_items(p_order_id);
  PERFORM private.release_order_inventory_units_internal(
    v_order.merchant_id, p_order_id, 'available'
  );

  INSERT INTO public.order_audit_events (
    merchant_id, order_id, actor_user_id, action, change_category,
    changed_fields, before_snapshot, after_snapshot, metadata
  ) VALUES (
    v_order.merchant_id,
    p_order_id,
    COALESCE(v_order.customer_id, p_order_id),
    'order.update',
    'customer_visible',
    ARRAY[
      'shipping_status', 'cancelled_at', 'cancellation_reason',
      'cancelled_by', 'cancellation_refund_mode'
    ],
    jsonb_build_object(
      'shipping_status', v_order.shipping_status,
      'cancelled_at', v_order.cancelled_at,
      'cancellation_reason', v_order.cancellation_reason,
      'cancelled_by', v_order.cancelled_by,
      'cancellation_refund_mode', v_order.cancellation_refund_mode
    ),
    jsonb_build_object(
      'shipping_status', 'cancelled',
      'cancelled_at', pg_catalog.now(),
      'cancellation_reason', v_reason,
      'cancelled_by', 'customer',
      'cancellation_refund_mode', v_refund_mode
    ),
    jsonb_build_object(
      'operation', 'guest_order_cancellation',
      'actor_kind', 'guest_tracking_token',
      'wallet_reversed', v_wallet_reversed,
      'savings_reversed', v_savings_reversed,
      'refund_mode', v_refund_mode
    )
  );

  PERFORM private.enqueue_order_cancellation_side_effects(
    p_order_id,
    v_order.merchant_id,
    CASE WHEN v_has_external_refund THEN 'automatic' ELSE 'manual' END,
    true
  );

  RETURN true;
END;
$$;

ALTER FUNCTION public.cancel_storefront_order_as_guest(uuid, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.cancel_storefront_order_as_guest(uuid, text, text)
  FROM PUBLIC, authenticated, service_role, postgres;
GRANT EXECUTE ON FUNCTION public.cancel_storefront_order_as_guest(uuid, text, text)
  TO anon, authenticated;

-- Token-gated read probe used by POST /api/storefront/orders/[id]/cancel
-- after cancel_storefront_order_as_guest commits so guest booked/approval
-- Oxygen cancellations immediately invoke the worker release path instead
-- of waiting exclusively for the background cron interval.
CREATE OR REPLACE FUNCTION public.guest_order_has_pending_oxygen_release(
  p_order_id uuid,
  p_tracking_token text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.orders o
    JOIN public.customers c
      ON c.id = o.customer_id
     AND c.merchant_id = o.merchant_id
    JOIN public.oxygen_workflows w
      ON w.order_id = o.id
     AND w.merchant_id = o.merchant_id
    JOIN oxygen_private.booking_cancellation_jobs j
      ON j.workflow_id = w.id
     AND j.order_id = o.id
    WHERE o.id = p_order_id
      AND NULLIF(pg_catalog.btrim(p_tracking_token), '') IS NOT NULL
      AND o.tracking_token = p_tracking_token
      AND c.user_id IS NULL
      AND o.payment_method = 'oxygen'
      AND o.cancelled_at IS NOT NULL
      AND j.status = 'pending'
      AND w.stage IN ('booked', 'approval_required')
  );
$$;

ALTER FUNCTION public.guest_order_has_pending_oxygen_release(uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.guest_order_has_pending_oxygen_release(uuid, text)
  FROM PUBLIC, authenticated, service_role, postgres;
GRANT EXECUTE ON FUNCTION public.guest_order_has_pending_oxygen_release(uuid, text)
  TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.guest_oxygen_booked_workflow_id(
  p_order_id uuid,
  p_tracking_token text
)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT w.id
  FROM public.orders o
  JOIN public.customers c
    ON c.id = o.customer_id
   AND c.merchant_id = o.merchant_id
  JOIN public.oxygen_workflows w
    ON w.order_id = o.id
   AND w.merchant_id = o.merchant_id
  WHERE o.id = p_order_id
    AND NULLIF(pg_catalog.btrim(p_tracking_token), '') IS NOT NULL
    AND o.tracking_token = p_tracking_token
    AND c.user_id IS NULL
    AND o.payment_method = 'oxygen'
    AND o.cancelled_at IS NULL
    AND o.shipping_status NOT IN ('cancelled', 'canceled')
    AND w.stage IN ('booked', 'approval_required')
  LIMIT 1;
$$;

ALTER FUNCTION public.guest_oxygen_booked_workflow_id(uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.guest_oxygen_booked_workflow_id(uuid, text)
  FROM PUBLIC, authenticated, service_role, postgres;
GRANT EXECUTE ON FUNCTION public.guest_oxygen_booked_workflow_id(uuid, text)
  TO anon, authenticated;

-- Detect any open pre-shipment unpaid Oxygen checkout order owned by the signed-in
-- customer, including orders that have not yet created an oxygen_workflows row.
-- Environment attribution contract (shared with guard_duplicate_open_oxygen_checkout_order):
-- 1) Orders with an oxygen_workflows row belong strictly to w.environment.
-- 2) Workflow-less Oxygen orders (w.id IS NULL) are attributed to the merchant's enabled
--    oxygen_private.runtime_bindings.environment (or 'production' when unbound/unconfigured).
CREATE OR REPLACE FUNCTION public.get_open_oxygen_checkout_order(
  p_merchant_id uuid,
  p_environment text DEFAULT 'production'
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'orderId', o.id,
    'orderNumber', o.order_number,
    'total', o.total,
    'currency', o.currency,
    'createdAt', o.created_at,
    'stage', w.stage,
    'canCancel', private.order_customer_cancellable(o.id)
  )
  FROM public.orders o
  JOIN public.customers c
    ON c.id = o.customer_id AND c.merchant_id = o.merchant_id
  LEFT JOIN public.oxygen_workflows w
    ON w.order_id = o.id
  LEFT JOIN oxygen_private.provider_states s
    ON s.workflow_id = w.id
  LEFT JOIN oxygen_private.runtime_bindings b
    ON b.merchant_id = o.merchant_id
   AND b.enabled
  WHERE (SELECT auth.uid()) IS NOT NULL
    AND c.user_id = (SELECT auth.uid())
    AND o.merchant_id = p_merchant_id
    AND p_environment IN ('staging', 'production')
    AND o.payment_method = 'oxygen'
    AND o.payment_status IN ('unpaid', 'pending')
    AND o.cancelled_at IS NULL
    AND o.shipped_at IS NULL
    AND o.delivered_at IS NULL
    AND o.shipping_status IN ('pending', 'processing')
    AND (
      w.environment = p_environment
      OR (
        w.id IS NULL
        AND COALESCE(b.environment, 'production') = p_environment
      )
    )
    AND (
      w.id IS NULL
      OR w.stage IN (
        'application_required', 'eligibility_required', 'kyc_required',
        'plan_required', 'booked', 'approval_required',
        'payment_required', 'ready_for_activation'
      )
    )
    AND NOT (
      COALESCE(s.state->>'eligibilityStatus', '') = 'completed'
      AND COALESCE(s.state->>'eligible', '') = 'false'
    )
  ORDER BY o.created_at DESC, o.id DESC
  LIMIT 1;
$$;

ALTER FUNCTION public.get_open_oxygen_checkout_order(uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_open_oxygen_checkout_order(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_open_oxygen_checkout_order(uuid, text)
  TO authenticated;

-- Serialize concurrent new Oxygen checkouts per (merchant_id, user_id, environment)
-- when inserting via create_storefront_order so a customer cannot create duplicate
-- open Oxygen orders from parallel requests or fail-open clients. Scoped to the active
-- Oxygen environment (`baci.oxygen_environment` GUC, else enabled runtime_bindings,
-- else 'production') using the same workflow-less attribution rule as
-- get_open_oxygen_checkout_order. Direct SQL fixture inserts remain unaffected.
CREATE OR REPLACE FUNCTION oxygen_private.guard_duplicate_open_oxygen_checkout_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid;
  v_guest_email text;
  v_target_env text;
BEGIN
  IF pg_catalog.current_setting('baci.skip_open_oxygen_duplicate_guard', true) = 'true'
     OR (
       COALESCE(
         pg_catalog.current_setting('baci.storefront_order_replay_context', true),
         ''
       ) <> 'create_storefront_order'
       AND COALESCE((SELECT auth.jwt()) ->> 'storefront_order_context', '') <> 'route'
       AND COALESCE((SELECT auth.jwt()) ->> 'agentic_context', '') <> 'checkout'
       AND COALESCE((SELECT auth.role()), '') NOT IN ('anon', 'authenticated')
       AND COALESCE(
         NULLIF(pg_catalog.current_setting('role', true), ''),
         ''
       ) NOT IN ('anon', 'authenticated')
     )
     OR NEW.payment_method IS DISTINCT FROM 'oxygen'
     OR COALESCE(
       NULLIF(pg_catalog.lower(pg_catalog.btrim(NEW.payment_status::text)), ''),
       'unpaid'
     ) NOT IN ('unpaid', 'pending')
     OR NEW.cancelled_at IS NOT NULL
     OR NEW.shipped_at IS NOT NULL
     OR NEW.delivered_at IS NOT NULL
     OR COALESCE(NEW.shipping_status, 'pending') NOT IN ('pending', 'processing')
     OR NEW.customer_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT c.user_id INTO v_user_id
  FROM public.customers c
  WHERE c.id = NEW.customer_id
    AND c.merchant_id = NEW.merchant_id;

  IF v_user_id IS NULL THEN
    v_guest_email := NULLIF(
      pg_catalog.lower(pg_catalog.btrim(NEW.customer_email)),
      ''
    );
    IF v_guest_email IS NULL THEN
      RETURN NEW;
    END IF;
  END IF;

  v_target_env := NULLIF(pg_catalog.current_setting('baci.oxygen_environment', true), '');
  IF v_target_env IS NOT NULL AND v_target_env NOT IN ('staging', 'production') THEN
    v_target_env := NULL;
  END IF;
  IF v_target_env IS NULL THEN
    SELECT b.environment INTO v_target_env
    FROM oxygen_private.runtime_bindings b
    WHERE b.merchant_id = NEW.merchant_id
      AND b.enabled
    LIMIT 1;
  END IF;
  v_target_env := COALESCE(v_target_env, 'production');

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      CASE
        WHEN v_user_id IS NOT NULL THEN
          'baci_open_oxygen_checkout:' || NEW.merchant_id::text || ':user:' || v_user_id::text || ':' || v_target_env
        ELSE
          'baci_open_oxygen_checkout:' || NEW.merchant_id::text || ':guest:' || v_guest_email || ':' || v_target_env
      END,
      0
    )
  );

  IF EXISTS (
    SELECT 1
    FROM public.orders o
    JOIN public.customers c
      ON c.id = o.customer_id AND c.merchant_id = o.merchant_id
    LEFT JOIN public.oxygen_workflows w
      ON w.order_id = o.id
    LEFT JOIN oxygen_private.provider_states s
      ON s.workflow_id = w.id
    LEFT JOIN oxygen_private.runtime_bindings b
      ON b.merchant_id = o.merchant_id
     AND b.enabled
    WHERE (
        (v_user_id IS NOT NULL AND c.user_id = v_user_id)
        OR (
          v_user_id IS NULL
          AND c.user_id IS NULL
          AND pg_catalog.lower(
            pg_catalog.btrim(COALESCE(o.customer_email, c.email))
          ) = v_guest_email
        )
      )
      AND o.merchant_id = NEW.merchant_id
      AND o.payment_method = 'oxygen'
      AND o.payment_status IN ('unpaid', 'pending')
      AND o.cancelled_at IS NULL
      AND o.shipped_at IS NULL
      AND o.delivered_at IS NULL
      AND o.shipping_status IN ('pending', 'processing')
      AND (
        w.environment = v_target_env
        OR (
          w.id IS NULL
          AND COALESCE(b.environment, 'production') = v_target_env
        )
      )
      AND (
        w.id IS NULL
        OR w.stage IN (
          'application_required', 'eligibility_required', 'kyc_required',
          'plan_required', 'booked', 'approval_required',
          'payment_required', 'ready_for_activation'
        )
      )
      AND NOT (
        COALESCE(s.state->>'eligibilityStatus', '') = 'completed'
        AND COALESCE(s.state->>'eligible', '') = 'false'
      )
  ) THEN
    RAISE EXCEPTION 'duplicate_open_oxygen_order' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION oxygen_private.guard_duplicate_open_oxygen_checkout_order() OWNER TO postgres;
REVOKE ALL ON FUNCTION oxygen_private.guard_duplicate_open_oxygen_checkout_order()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_duplicate_open_oxygen_checkout_order ON public.orders;
CREATE TRIGGER trg_guard_duplicate_open_oxygen_checkout_order
  BEFORE INSERT ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION oxygen_private.guard_duplicate_open_oxygen_checkout_order();

-- Extend get_order_tracking with SSoT can_cancel (computed only for token lookups).
DROP FUNCTION IF EXISTS public.get_order_tracking(text, uuid, text, text, text);

CREATE FUNCTION public.get_order_tracking(
  p_merchant_slug TEXT,
  p_order_id UUID DEFAULT NULL,
  p_order_number TEXT DEFAULT NULL,
  p_email TEXT DEFAULT NULL,
  p_tracking_token TEXT DEFAULT NULL
)
RETURNS TABLE (
  id UUID,
  order_number TEXT,
  shipping_status TEXT,
  payment_status TEXT,
  payment_method TEXT,
  subtotal NUMERIC,
  shipping_cost NUMERIC,
  discount_amount NUMERIC,
  tax_amount NUMERIC,
  gift_wrapping_fee NUMERIC,
  total NUMERIC,
  amount_paid NUMERIC,
  wallet_amount_used NUMERIC,
  wallet_ledger_used NUMERIC,
  savings_ledger_used NUMERIC,
  wallet_reversal_completed BOOLEAN,
  wallet_reversed_credit NUMERIC,
  currency TEXT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  customer_name TEXT,
  billing_company_name TEXT,
  customer_email TEXT,
  customer_phone TEXT,
  shipping_address JSONB,
  tracking_number TEXT,
  shipping_provider TEXT,
  paid_at TIMESTAMPTZ,
  shipped_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  external_source TEXT,
  import_job_id UUID,
  merchant_id UUID,
  merchant_business_name TEXT,
  merchant_slug TEXT,
  merchant_logo_url TEXT,
  merchant_support_email TEXT,
  merchant_support_phone TEXT,
  merchant_phone TEXT,
  items JSONB,
  payment_accounts JSONB,
  notification_delivered BOOLEAN,
  payment_due_date DATE,
  can_cancel BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email TEXT;
  v_merchant_id UUID;
  v_order_id UUID;
  v_is_token_lookup BOOLEAN := FALSE;
BEGIN
  IF p_merchant_slug IS NULL OR pg_catalog.btrim(p_merchant_slug) = '' THEN
    RAISE EXCEPTION 'merchant_slug_required';
  END IF;

  SELECT m.id INTO v_merchant_id
  FROM public.merchants m
  WHERE pg_catalog.lower(m.slug) = pg_catalog.lower(pg_catalog.btrim(p_merchant_slug))
  LIMIT 1;

  IF v_merchant_id IS NULL THEN
    RETURN;
  END IF;

  IF p_tracking_token IS NOT NULL AND pg_catalog.btrim(p_tracking_token) != '' THEN
    v_is_token_lookup := TRUE;
    SELECT o.id INTO v_order_id
    FROM public.orders o
    WHERE o.merchant_id = v_merchant_id
      AND o.tracking_token = p_tracking_token
    LIMIT 1;
  ELSE
    v_email := pg_catalog.lower(pg_catalog.btrim(p_email));

    IF v_email IS NULL OR v_email = '' THEN
      RAISE EXCEPTION 'email_required';
    END IF;

    IF p_order_id IS NULL AND (p_order_number IS NULL OR pg_catalog.btrim(p_order_number) = '') THEN
      RAISE EXCEPTION 'order_id_or_number_required';
    END IF;

    SELECT o.id INTO v_order_id
    FROM public.orders o
    WHERE o.merchant_id = v_merchant_id
      AND pg_catalog.lower(o.customer_email) = v_email
      AND (
        (
          p_order_id IS NOT NULL
          AND p_order_number IS NOT NULL
          AND o.id = p_order_id
          AND o.order_number = p_order_number
        )
        OR (
          p_order_id IS NOT NULL
          AND p_order_number IS NULL
          AND o.id = p_order_id
        )
        OR (
          p_order_id IS NULL
          AND p_order_number IS NOT NULL
          AND o.order_number = p_order_number
        )
      )
    LIMIT 1;
  END IF;

  IF v_order_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    o.id,
    o.order_number,
    o.shipping_status,
    o.payment_status,
    o.payment_method,
    o.subtotal,
    o.shipping_fee AS shipping_cost,
    o.discount_amount,
    o.tax_amount,
    o.gift_wrapping_fee,
    o.total,
    o.amount_paid,
    COALESCE(o.wallet_amount_used, 0) AS wallet_amount_used,
    GREATEST(
      COALESCE(
        (
          SELECT SUM(GREATEST(t.amount, 0))
          FROM public.customer_wallet_transactions t
          WHERE t.source_id = o.id
            AND t.merchant_id = o.merchant_id
            AND t.source_type = 'order_redemption'
            AND t.type = 'redemption'
            AND t.status = 'completed'
        ),
        0
      ) - COALESCE(
        (
          SELECT SUM(GREATEST(t.amount, 0))
          FROM public.customer_wallet_transactions t
          WHERE t.source_id = o.id
            AND t.merchant_id = o.merchant_id
            AND t.source_type = 'order_reversal'
            AND t.status = 'completed'
        ),
        0
      ),
      0
    ) AS wallet_ledger_used,
    COALESCE(
      (
        SELECT SUM(GREATEST(r.amount, 0))
        FROM public.customer_savings_redemptions r
        WHERE r.order_id = o.id
          AND r.merchant_id = o.merchant_id
          AND NOT (COALESCE(r.metadata, '{}'::jsonb) ? 'reversed_at')
      ),
      0
    ) AS savings_ledger_used,
    EXISTS (
      SELECT 1
      FROM public.customer_wallet_transactions rev
      WHERE rev.source_id = o.id
        AND rev.merchant_id = o.merchant_id
        AND rev.source_type = 'order_reversal'
        AND rev.status = 'completed'
    ) AS wallet_reversal_completed,
    COALESCE(
      (
        SELECT SUM(GREATEST(rev.amount, 0))
        FROM public.customer_wallet_transactions rev
        WHERE rev.source_id = o.id
          AND rev.merchant_id = o.merchant_id
          AND rev.source_type = 'order_reversal'
          AND rev.status = 'completed'
      ),
      0
    ) AS wallet_reversed_credit,
    o.currency,
    o.created_at,
    o.updated_at,
    o.customer_name,
    o.billing_company_name,
    CASE WHEN v_is_token_lookup THEN o.customer_email
    ELSE
      CASE WHEN o.customer_email IS NULL OR o.customer_email = '' THEN '***'
           WHEN pg_catalog.strpos(o.customer_email, '@') = 0 THEN '***'
           WHEN pg_catalog.length(pg_catalog.split_part(o.customer_email, '@', 1)) <= 2
             THEN pg_catalog.left(pg_catalog.split_part(o.customer_email, '@', 1), 1) || '***@' || pg_catalog.split_part(o.customer_email, '@', 2)
           ELSE pg_catalog.left(pg_catalog.split_part(o.customer_email, '@', 1), 2) || '***@' || pg_catalog.split_part(o.customer_email, '@', 2)
      END
    END AS customer_email,
    CASE WHEN v_is_token_lookup THEN o.customer_phone
    ELSE
      CASE WHEN o.customer_phone IS NULL OR o.customer_phone = '' THEN '***'
           WHEN pg_catalog.length(o.customer_phone) <= 6 THEN pg_catalog.repeat('*', pg_catalog.length(o.customer_phone))
           ELSE pg_catalog.left(o.customer_phone, 2) || pg_catalog.repeat('*', GREATEST(pg_catalog.length(o.customer_phone) - 4, 2)) || pg_catalog.right(o.customer_phone, 2)
      END
    END AS customer_phone,
    o.shipping_address,
    o.tracking_number,
    o.shipping_provider,
    o.paid_at,
    o.shipped_at,
    o.delivered_at,
    o.cancelled_at,
    o.external_source,
    o.import_job_id,
    m.id AS merchant_id,
    m.business_name AS merchant_business_name,
    m.slug AS merchant_slug,
    m.logo_url AS merchant_logo_url,
    m.support_email AS merchant_support_email,
    m.support_phone AS merchant_support_phone,
    m.phone AS merchant_phone,
    COALESCE(
      (
        SELECT pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'id', oi.id,
            'product_id', oi.product_id,
            'image_url', oi.image_url,
            'name', oi.name,
            'condition', oi.condition,
            'variant_name', oi.variant_name,
            'quantity', oi.quantity,
            'price', oi.price,
            'assurance_fee', oi.assurance_fee,
            'line_extension_amount', oi.line_extension_amount,
            'product_images', p.images
          )
          ORDER BY oi.line_id NULLS LAST, oi.id
        )
        FROM public.order_items oi
        LEFT JOIN public.products p ON p.id = oi.product_id
        WHERE oi.order_id = o.id
      ),
      '[]'::jsonb
    ) AS items,
    COALESCE(
      (
        SELECT pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'account_number', opa.account_number,
            'bank_name', opa.bank_name,
            'account_name', opa.account_name,
            'provider', CASE opa.provider WHEN 'piggyvest' THEN 'one_time' ELSE opa.provider END,
            'assignment_customer_email_source', opa.assignment_customer_email_source,
            'created_at', opa.created_at,
            'assigned_at', opa.assigned_at,
            'expires_at', opa.expires_at
          )
          ORDER BY opa.created_at DESC NULLS LAST, opa.account_number
        )
        FROM public.order_payment_accounts opa
        WHERE opa.order_id = o.id
      ),
      '[]'::jsonb
    ) AS payment_accounts,
    EXISTS (
      SELECT 1
      FROM public.immediate_order_notification_claims c
      WHERE c.order_id = o.id
        AND c.status = 'sent'
    ) AS notification_delivered,
    o.payment_due_date,
    CASE
      WHEN v_is_token_lookup
        AND EXISTS (
          SELECT 1
          FROM public.customers cust
          WHERE cust.id = o.customer_id
            AND cust.user_id IS NULL
        )
      THEN private.order_customer_cancellable(o.id)
      ELSE FALSE
    END AS can_cancel
  FROM public.orders o
  JOIN public.merchants m ON m.id = o.merchant_id
  WHERE o.id = v_order_id
  LIMIT 1;
END;
$$;

ALTER FUNCTION public.get_order_tracking(text, uuid, text, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_order_tracking(text, uuid, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_order_tracking(text, uuid, text, text, text)
  TO anon, authenticated, service_role;
