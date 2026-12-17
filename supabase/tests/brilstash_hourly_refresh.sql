-- Chronological replay includes pg_cron on supported Supabase installations.
DO $$
BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT FROM cron.job WHERE jobname='brilstash-full-hourly'
        AND active AND schedule='17 * * * *'
        AND command='SELECT private.refresh_brilstash_full();'
        AND database=current_database()
    ) THEN RAISE EXCEPTION 'Missing BrilStash hourly job'; END IF;
  END IF;
  IF has_function_privilege('service_role','private.refresh_brilstash_full(uuid)','EXECUTE')
    OR has_table_privilege('baci_brilstash_reader','private.brilstash_full_refreshes','INSERT,UPDATE,DELETE')
  THEN RAISE EXCEPTION 'Unexpected BrilStash refresh permissions'; END IF;
  PERFORM private.refresh_brilstash_full();
END $$;
