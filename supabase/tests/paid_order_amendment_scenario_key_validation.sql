\set ON_ERROR_STOP on
\ir fixtures/paid-order-amendments/verified-funding-setup.inc.sql
BEGIN;

DO $$
DECLARE
  fixture jsonb := pg_temp.verified_funding_fixture('credit_direct');
  order_id uuid;
BEGIN
  order_id := (fixture->>'order')::uuid;
  UPDATE private.paid_order_amendment_config
  SET scenarios = ARRAY['verified_funds:credit_direct:serialized_variant:upgrade:typo']
  WHERE merchant_id = (fixture->>'merchant')::uuid;

  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',fixture->>'actor',true);
  IF public.read_paid_order_amendment_workspace(order_id)->>'canStart' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Malformed Credit Direct scenario key advertised paid-order changes';
  END IF;
  BEGIN
    PERFORM public.preview_paid_order_amendment(order_id,jsonb_build_object(
      'lineId',fixture->>'line',
      'replacement',jsonb_build_object('kind','variant','id',fixture->>'variant')));
    RAISE EXCEPTION 'Malformed Credit Direct scenario key admitted a preview';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'scenario_disabled' THEN RAISE; END IF;
  END;
END;
$$;

ROLLBACK;
