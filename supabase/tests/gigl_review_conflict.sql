-- Exercise the live trigger against the actual review indexes without real charges.
BEGIN;
CREATE TEMP TABLE gigl_review_fixture (
  id uuid, order_id uuid, merchant_id uuid, status text, failure_code text, provider_reference text
);
CREATE TRIGGER gigl_review_test AFTER UPDATE OF status ON gigl_review_fixture
  FOR EACH ROW EXECUTE FUNCTION private.enqueue_gigl_wallet_shipping_charge_review();
DO $$
DECLARE
  v_owner uuid := gen_random_uuid();
  test_order uuid := gen_random_uuid();
  test_merchant uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (
    id, instance_id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data
  ) VALUES (
    v_owner, '00000000-0000-0000-0000-000000000000', 'authenticated',
    'authenticated', 'owner@gigl-review.example.com', 'test',
    now(), now(), now(), '{}'::jsonb, '{}'::jsonb
  );
  INSERT INTO public.merchants (id, user_id, email, business_name, slug)
  VALUES (test_merchant, v_owner, 'gigl-review@example.com', 'GIGL Arrival', 'gigl-review');
  INSERT INTO public.orders (id, merchant_id, order_number, total, shipping_status)
  VALUES (test_order, test_merchant, 'GIGL-REV-001', 1000, 'processing');

  INSERT INTO gigl_review_fixture VALUES
    (gen_random_uuid(), test_order, test_merchant, 'provider_submitting', 'STALE_PROVIDER_SUBMISSION', NULL),
    (gen_random_uuid(), test_order, test_merchant, 'provider_submitting', 'STALE_PROVIDER_SUBMISSION', NULL);
  UPDATE gigl_review_fixture SET status = 'needs_reconciliation';
  IF (SELECT count(*) FROM public.reconciliation_review WHERE order_id = test_order
      AND issue_type = 'gigl_wallet_shipping_charge_ambiguous' AND resolved_at IS NULL) <> 1 THEN
    RAISE EXCEPTION 'Expected one open GIG review';
  END IF;
END;
$$;
ROLLBACK;
