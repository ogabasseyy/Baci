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
      ORDER BY pv.product_id, vi.id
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
      ORDER BY pv.product_id, vi.id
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
    ORDER BY oi.product_id, oi.id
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

CREATE OR REPLACE FUNCTION private.release_order_inventory_units(
  p_merchant_id uuid,
  p_order_id uuid,
  p_target_status text DEFAULT 'available'
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF COALESCE((SELECT auth.role()), '') <> 'service_role'
     AND NOT public.has_merchant_access(p_merchant_id) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN private.release_order_inventory_units_internal(
    p_merchant_id, p_order_id, p_target_status
  );
END;
$$;

ALTER FUNCTION private.release_order_inventory_units(uuid, uuid, text) OWNER TO postgres;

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
          o.payment_status = 'paid'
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

  needle := 'IF v_order.cancelled_at IS NOT NULL OR v_order.currency<>''NGN''';
  occurrences := (length(definition) - length(replace(definition, needle, ''))) / length(needle);
  IF occurrences <> 1 THEN
    RAISE EXCEPTION 'Unexpected Oxygen runtime enqueue cancelled_at pattern count: %', occurrences;
  END IF;
  definition := replace(
    definition,
    needle,
    'IF (v_order.cancelled_at IS NOT NULL AND NOT (p_operation=''enqueue'' AND v_action=''cancel_booking'' AND v_order.cancelled_by IN (''customer'',''merchant'') AND v_order.payment_method=''oxygen'' AND COALESCE(NULLIF(pg_catalog.lower(pg_catalog.btrim(v_order.payment_status)),''''),''unpaid'') IN (''unpaid'',''pending'') AND w.stage IN (''booked'',''approval_required'') AND NOT EXISTS (SELECT 1 FROM oxygen_private.payment_recovery pr WHERE pr.workflow_id=w.id) AND NOT EXISTS (SELECT 1 FROM oxygen_private.general_activations ga WHERE ga.workflow_id=w.id) AND NOT EXISTS (SELECT 1 FROM oxygen_private.provider_states ps WHERE ps.workflow_id=w.id AND COALESCE(ps.state->>''paymentComplete'','''')=''true''))) OR v_order.currency<>''NGN'''
  );

  EXECUTE definition;
END $oxygen_runtime_cancel$;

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

  PERFORM private.transition_verified_abandoned_captures_for_cancel(
    p_order_id, v_order.merchant_id
  );

  v_has_external_refund := private.order_has_external_refundable_payment(
    p_order_id, v_order.merchant_id
  );
  IF v_has_external_refund THEN
    v_refund_mode := 'automatic';
  ELSE
    v_refund_mode := v_order.cancellation_refund_mode;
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

  IF v_has_external_refund THEN
    PERFORM private.enqueue_order_cancellation_side_effects(
      p_order_id, v_order.merchant_id, 'automatic', false
    );
  END IF;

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
    ARRAY['payment_status', 'shipping_status', 'cancelled_at', 'cancellation_reason', 'cancelled_by'],
    jsonb_build_object(
      'payment_status', v_order.payment_status,
      'shipping_status', v_order.shipping_status,
      'cancelled_at', v_order.cancelled_at,
      'cancellation_reason', v_order.cancellation_reason,
      'cancelled_by', v_order.cancelled_by
    ),
    jsonb_build_object(
      'payment_status', 'cancelled',
      'shipping_status', 'cancelled',
      'cancelled_at', pg_catalog.now(),
      'cancellation_reason', v_reason,
      'cancelled_by', 'customer'
    ),
    jsonb_build_object(
      'operation', 'redvault_customer_order_cancellation',
      'wallet_reversed', v_wallet_reversed,
      'savings_reversed', v_savings_reversed
    )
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
      ARRAY['payment_status', 'shipping_status', 'cancelled_at', 'cancellation_reason', 'cancelled_by'],
      jsonb_build_object(
        'payment_status', v_order.payment_status,
        'shipping_status', v_order.shipping_status,
        'cancelled_at', v_order.cancelled_at,
        'cancellation_reason', v_order.cancellation_reason,
        'cancelled_by', v_order.cancelled_by
      ),
      jsonb_build_object(
        'payment_status', 'cancelled',
        'shipping_status', 'cancelled',
        'cancelled_at', pg_catalog.now(),
        'cancellation_reason', v_reason,
        'cancelled_by', 'customer'
      ),
      jsonb_build_object(
        'operation', 'redvault_guest_order_cancellation',
        'actor_kind', 'guest_tracking_token'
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

  PERFORM private.transition_verified_abandoned_captures_for_cancel(
    p_order_id, v_order.merchant_id
  );

  v_has_external_refund := private.order_has_external_refundable_payment(
    p_order_id, v_order.merchant_id
  );
  IF v_has_external_refund THEN
    v_refund_mode := 'automatic';
  ELSE
    v_refund_mode := v_order.cancellation_refund_mode;
  END IF;

  UPDATE public.orders o
  SET shipping_status = 'cancelled',
      cancelled_at = pg_catalog.now(),
      cancellation_reason = v_reason,
      cancelled_by = 'customer',
      cancellation_refund_mode = v_refund_mode,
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

-- Detect any open pre-shipment unpaid Oxygen checkout order owned by the signed-in
-- customer, including orders that have not yet created an oxygen_workflows row.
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
    AND (w.id IS NULL OR w.environment = p_environment)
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

-- Serialize concurrent new Oxygen checkouts per (merchant_id, user_id) when
-- inserting via create_storefront_order so a customer cannot create duplicate
-- open Oxygen orders from parallel requests or fail-open clients. Direct SQL
-- fixture inserts in rollback tests remain unaffected.
CREATE OR REPLACE FUNCTION oxygen_private.guard_duplicate_open_oxygen_checkout_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid;
BEGIN
  IF pg_catalog.current_setting('baci.storefront_order_replay_context', true)
       IS DISTINCT FROM 'create_storefront_order'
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
    RETURN NEW;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'baci_open_oxygen_checkout:' || NEW.merchant_id::text || ':' || v_user_id::text,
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
    WHERE c.user_id = v_user_id
      AND o.merchant_id = NEW.merchant_id
      AND o.payment_method = 'oxygen'
      AND o.payment_status IN ('unpaid', 'pending')
      AND o.cancelled_at IS NULL
      AND o.shipped_at IS NULL
      AND o.delivered_at IS NULL
      AND o.shipping_status IN ('pending', 'processing')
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
        AND NOT (
          o.payment_method IS NOT DISTINCT FROM 'oxygen'
          AND EXISTS (
            SELECT 1
            FROM public.oxygen_workflows w
            WHERE w.order_id = o.id
              AND w.stage IN ('booked', 'approval_required')
          )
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
