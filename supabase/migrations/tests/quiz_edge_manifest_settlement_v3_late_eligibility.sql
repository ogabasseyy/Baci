CREATE FUNCTION pg_temp.assert_late_archive_exclusions(
  e uuid, v text, a uuid, c uuid, player uuid
) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  late_exclusion text;
  ban_until timestamptz := clock_timestamp() + interval '1 day';
  response jsonb;
BEGIN
  -- Each exclusion arrives after candidate selection and the immutable receipt.
  FOREACH late_exclusion IN ARRAY ARRAY['ban','indefinite_ban','soft_delete','disqualification'] LOOP
    CASE late_exclusion
      WHEN 'ban' THEN
        UPDATE auth.users SET banned_until=ban_until WHERE id=player;
      WHEN 'indefinite_ban' THEN
        UPDATE auth.users SET banned_until='infinity' WHERE id=player;
      WHEN 'soft_delete' THEN
        UPDATE public.customers SET deleted_at=clock_timestamp() WHERE id=c;
      WHEN 'disqualification' THEN
        UPDATE public.quiz_attempts SET status='disqualified' WHERE id=a;
    END CASE;
    response := public.activate_quiz_edge_archive_v3(e,v);
    IF response->'archiveReadyForActivation' IS DISTINCT FROM 'false'::jsonb
      OR response->>'archiveBlockedReason' IS DISTINCT FROM 'winner_ineligible'
      OR response->>'archivePublicationVersion' IS DISTINCT FROM v
      OR response IS DISTINCT FROM public.activate_quiz_edge_archive_v3(e,v)
      OR EXISTS(SELECT 1 FROM pg_temp.award_transfers)
      OR EXISTS(SELECT 1 FROM public.quiz_awards WHERE event_id=e)
      OR EXISTS(SELECT 1 FROM private.quiz_edge_award_receipts WHERE event_id=e AND activated_at IS NOT NULL)
      OR NOT EXISTS(SELECT 1 FROM public.quiz_events WHERE id=e AND status='active'
        AND results_published_at IS NULL AND award_finalized_at IS NULL)
      THEN RAISE EXCEPTION 'post-candidate % leaked award or publication',late_exclusion; END IF;
    IF late_exclusion = 'ban' THEN
      IF response->'archiveRetryAfterMs' IS DISTINCT FROM to_jsonb(ceil(extract(epoch FROM ban_until)*1000)::bigint)
        THEN RAISE EXCEPTION 'temporary winner ban did not provide an exact retry deadline'; END IF;
    ELSIF response ? 'archiveRetryAfterMs' THEN
      RAISE EXCEPTION 'permanent winner ineligibility returned a retry deadline';
    END IF;
    CASE late_exclusion
      WHEN 'ban' THEN UPDATE auth.users SET banned_until=statement_timestamp()-interval '1 second' WHERE id=player;
      WHEN 'indefinite_ban' THEN UPDATE auth.users SET banned_until=statement_timestamp()-interval '1 second' WHERE id=player;
      WHEN 'soft_delete' THEN UPDATE public.customers SET deleted_at=NULL WHERE id=c;
      WHEN 'disqualification' THEN UPDATE public.quiz_attempts SET status='scored' WHERE id=a;
    END CASE;
  END LOOP;
END;
$$;
