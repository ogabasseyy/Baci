-- Two independent DB sessions, no sleeps. A retains its transaction after
-- recording, then B records and commits before A releases the contended lock.
CREATE FUNCTION public.fixture_receipt_race(p_shared_batch boolean)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); f uuid:=gen_random_uuid();
  ga uuid:=gen_random_uuid(); gb uuid:=gen_random_uuid();
  ba text:=gen_random_uuid()::text; bb text:=CASE WHEN p_shared_batch THEN ba ELSE gen_random_uuid()::text END;
  fa jsonb; fb jsonb; accepted boolean;
BEGIN
  PERFORM public.dblink_exec('dispute_writer',format(
    'INSERT INTO public.fixture_batch VALUES (%L),(%L) ON CONFLICT DO NOTHING',ba,bb));
  fa:=jsonb_build_object('attemptId',a,'batchId',ba,'scope',jsonb_build_object('environment','production'));
  fb:=jsonb_build_object('attemptId',b,'batchId',bb,'scope',jsonb_build_object('environment','production'));
  PERFORM public.dblink_exec('dispute_writer',format(
    'INSERT INTO jumia_create_private.attempt(attempt_id,feed_group_id,frame) VALUES (%L,%L,%L),(%L,%L,%L)',a,ga,fa,b,gb,fb));
  PERFORM public.dblink_exec('dispute_writer',format(
    'INSERT INTO public.jumia_product_export_batch_feeds(id,attempt_token) VALUES (%L,%L),(%L,%L)',ga,a,gb,b));
  PERFORM public.dblink_exec('dispute_writer',format(
    'INSERT INTO jumia_create_private.feed_member VALUES(%L,%L,''A'',''P'',''1'',1),(%L,%L,''B'',''P'',''2'',1)',
      ga,gen_random_uuid(),gb,gen_random_uuid()));
  PERFORM public.dblink_exec('dispute_writer','BEGIN');
  SELECT ok INTO accepted FROM public.dblink('dispute_writer',format(
    'SELECT jumia_create_private.record_create_receipt(%L,%L)',fa,f)) AS r(ok boolean);
  ASSERT accepted IS TRUE,'A acquired a valid provisional receipt and still holds its locks';
  ASSERT NOT jumia_create_private.record_create_receipt(fb,f),'B cannot attach the same feed';
  PERFORM public.dblink_exec('dispute_writer','COMMIT');
  -- B commits when this call returns; test in a separate statement below.
  PERFORM set_config('fixture.receipt_race_a',a::text,false);
  PERFORM set_config('fixture.receipt_race_b',b::text,false);
END $$;

CREATE FUNCTION public.fixture_assert_receipt_race()
RETURNS void LANGUAGE plpgsql AS $$
DECLARE a uuid:=current_setting('fixture.receipt_race_a')::uuid;
  b uuid:=current_setting('fixture.receipt_race_b')::uuid; r jumia_create_private.create_receipt;
BEGIN
  SELECT * INTO STRICT r FROM jumia_create_private.create_receipt WHERE attempt_id=a;
  ASSERT jumia_create_private.create_receipt_is_disputed(a,r.environment,r.feed_id),
    'the concurrent second observation must durably dispute A';
  ASSERT jumia_create_private.load_create_settlement(a) IS NULL
    AND jumia_create_private.load_create_settlement(b) IS NULL,
    'neither attempt can load after the concurrent conflict';
END $$;

-- Distinct scopes contend only on the environment/feed advisory key.
SELECT public.fixture_receipt_race(false);
SELECT public.fixture_assert_receipt_race();
-- Shared R2 batch contends before reaching the feed advisory key.
SELECT public.fixture_receipt_race(true);
SELECT public.fixture_assert_receipt_race();
