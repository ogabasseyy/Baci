-- Invoked by run_jumia_order_cross_window_overlap.py as the restricted owner.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
CREATE TEMP TABLE overlap_suppression_observed (name text PRIMARY KEY, suppressed boolean NOT NULL);
CREATE FUNCTION pg_temp.observe_overlap_suppression() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE suppressed boolean:=current_setting('baci.order_notification_outbox.suppress_enqueue',true) IS NOT DISTINCT FROM 'true';
BEGIN
  IF NEW.name='fixture rejected child update' THEN
    ASSERT suppressed,'rejected child update did not run with suppression enabled';
    RAISE check_violation USING MESSAGE='fixture rejected child update';
  END IF;
  INSERT INTO pg_temp.overlap_suppression_observed VALUES(NEW.name,suppressed);
  RETURN NEW;
END $$;
CREATE TRIGGER fixture_observe_overlap_suppression AFTER UPDATE ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION pg_temp.observe_overlap_suppression();

DO $$
DECLARE
  canonical constant uuid:='a93c6ecb-c2d6-4c00-a25c-9495afa83fe4';
  suppression_key constant text:='baci.order_notification_outbox.suppress_enqueue';
  items constant jsonb:='[{"price":1,"fulfillment_data":{"source_platform":"jumia","jumia_order_item_id":"synthetic-line"}}]';
  scenario text; title text; previous_value text; ordinary_title text;
BEGIN
  ASSERT NOT (SELECT rolsuper FROM pg_roles WHERE rolname=current_user),'migration owner must not be superuser';
  ASSERT current_setting(suppression_key,true) IS NULL,'expected a fresh connection without a suppression value';
  INSERT INTO public.orders(id,order_number,total) VALUES(canonical,'SYNTHETIC-OVERLAP',1);
  INSERT INTO public.order_items(order_id,name,price,quantity,line_extension_amount,fulfillment_data)
    VALUES(canonical,'original',1,1,1,items#>'{0,fulfillment_data}');

  FOREACH scenario IN ARRAY ARRAY['absent','false','true'] LOOP
    IF scenario<>'absent' THEN PERFORM set_config(suppression_key,scenario,true); END IF;
    previous_value:=current_setting(suppression_key,true);
    title:='overlap child ('||scenario||')';
    ordinary_title:='ordinary child ('||scenario||')';
    ASSERT jumia_order_private.reconcile_work_overlap_items(canonical,jsonb_set(items,'{0,name}',to_jsonb(title))) IS TRUE;
    ASSERT (SELECT suppressed FROM pg_temp.overlap_suppression_observed WHERE name=title) IS TRUE;
    -- PostgreSQL can leave an empty placeholder after the first local assignment.
    ASSERT coalesce(current_setting(suppression_key,true),'')=coalesce(previous_value,''),
      'successful reconciliation changed the caller value: '||scenario;
    ASSERT EXISTS(SELECT FROM public.order_items WHERE order_id=canonical AND name=title);

    BEGIN
      PERFORM jumia_order_private.reconcile_work_overlap_items(canonical,
        jsonb_set(items,'{0,name}','"fixture rejected child update"'));
      RAISE EXCEPTION 'expected the child update to fail';
    EXCEPTION WHEN check_violation THEN
      ASSERT SQLERRM='fixture rejected child update','unexpected child-update exception';
    END;
    ASSERT coalesce(current_setting(suppression_key,true),'')=coalesce(previous_value,''),
      'failed reconciliation changed the caller value: '||scenario;
    ASSERT EXISTS(SELECT FROM public.order_items WHERE order_id=canonical AND name=title);

    UPDATE public.order_items SET name=ordinary_title WHERE order_id=canonical;
    ASSERT (SELECT suppressed FROM pg_temp.overlap_suppression_observed WHERE name=ordinary_title)
      IS NOT DISTINCT FROM (scenario='true'),'ordinary update did not observe the caller setting: '||scenario;
  END LOOP;
END $$;
ROLLBACK;
\echo Jumia overlap: restricted owner replay and absent/false/true suppression restoration passed
