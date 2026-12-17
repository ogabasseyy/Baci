-- Only retire an unused checkout shell during the owner's account deletion.
-- Never relax the workflow FK. Any remaining workflow aborts the entire
-- transaction, including earlier cleanup for another merchant.
CREATE FUNCTION oxygen_private.release_unused_cancelled_checkout()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF OLD.user_id IS NULL OR OLD.user_id IS DISTINCT FROM auth.uid() THEN
    RETURN OLD;
  END IF;

  -- Direct customer deletes must retain their original privileges and behavior.
  IF current_user <> pg_catalog.pg_get_userbyid((
    SELECT proowner FROM pg_catalog.pg_proc
    WHERE oid = 'public.delete_current_storefront_account()'::regprocedure
  )) THEN
    RETURN OLD;
  END IF;

  DELETE FROM public.oxygen_workflows w
  USING public.orders o
  WHERE w.customer_id = OLD.id AND w.merchant_id = OLD.merchant_id
    AND o.id = w.order_id AND o.customer_id = OLD.id AND o.merchant_id = OLD.merchant_id
    AND o.payment_method = 'oxygen' AND o.payment_status = 'unpaid'
    AND o.cancelled_at IS NOT NULL AND o.shipping_status = 'cancelled'
    AND coalesce(o.amount_paid, 0) = 0 AND coalesce(o.wallet_amount_used, 0) = 0
    AND w.stage = 'application_required' AND w.version = 0
    AND NOT EXISTS (SELECT FROM oxygen_private.commands x WHERE x.workflow_id = w.id)
    AND NOT EXISTS (SELECT FROM oxygen_private.provider_states x WHERE x.workflow_id = w.id)
    AND NOT EXISTS (SELECT FROM oxygen_private.history x WHERE x.workflow_id = w.id)
    AND NOT EXISTS (SELECT FROM oxygen_private.provider_reference_history x WHERE x.workflow_id = w.id)
    AND NOT EXISTS (SELECT FROM oxygen_private.attempt_diagnostics x WHERE x.workflow_id = w.id)
    AND NOT EXISTS (SELECT FROM oxygen_private.booking_blocks x WHERE x.workflow_id = w.id)
    AND NOT EXISTS (SELECT FROM oxygen_private.saved_plans x WHERE x.workflow_id = w.id)
    AND NOT EXISTS (SELECT FROM oxygen_private.plan_selections x WHERE x.workflow_id = w.id)
    AND NOT EXISTS (SELECT FROM oxygen_private.cancelled_plan_references x WHERE x.workflow_id = w.id)
    AND NOT EXISTS (SELECT FROM oxygen_private.repayment_booking_bindings x WHERE x.workflow_id = w.id)
    AND NOT EXISTS (SELECT FROM oxygen_private.eligibility_jobs x WHERE x.workflow_id = w.id)
    AND NOT EXISTS (SELECT FROM oxygen_private.booking_cancellation_jobs x WHERE x.workflow_id = w.id)
    AND NOT EXISTS (SELECT FROM oxygen_private.precheck_verifications x WHERE x.workflow_id = w.id);
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION oxygen_private.release_unused_cancelled_checkout() FROM PUBLIC;
CREATE TRIGGER oxygen_release_unused_cancelled_checkout
BEFORE DELETE ON public.customers FOR EACH ROW
EXECUTE FUNCTION oxygen_private.release_unused_cancelled_checkout();
