BEGIN;
DO $$
DECLARE signup regprocedure := 'public.subscribe_newsletter(text,uuid,text)'::regprocedure;
BEGIN
  IF has_function_privilege('anon', signup, 'EXECUTE')
    OR has_function_privilege('authenticated', signup, 'EXECUTE')
    OR has_function_privilege('email_marketing_worker', signup, 'EXECUTE')
    OR NOT has_function_privilege('newsletter_intake', signup, 'EXECUTE')
    OR has_table_privilege('newsletter_intake', 'public.newsletter_subscribers', 'INSERT')
  THEN
    RAISE EXCEPTION 'Newsletter subscription is not confined to the signup capability';
  END IF;
END;
$$;
ROLLBACK;
