BEGIN;

CREATE SEQUENCE private.quiz_edge_admission_email_revision
  AS bigint MAXVALUE 9007199254740991;
REVOKE ALL ON SEQUENCE private.quiz_edge_admission_email_revision
  FROM PUBLIC, anon, authenticated, service_role, quiz_edge_batch_worker;

CREATE TABLE private.quiz_edge_admission_email_epochs (
  customer_id uuid PRIMARY KEY REFERENCES public.customers(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  revision bigint NOT NULL,
  changed_at timestamptz NOT NULL
);
CREATE INDEX quiz_edge_admission_email_epochs_recent_idx
  ON private.quiz_edge_admission_email_epochs (merchant_id, changed_at);
ALTER TABLE private.quiz_edge_admission_email_epochs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.quiz_edge_admission_email_epochs
  FROM PUBLIC, anon, authenticated, service_role, quiz_edge_batch_worker;

CREATE FUNCTION private.record_quiz_edge_admission_email_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  affected_user uuid;
  affected_customer uuid;
BEGIN
  IF TG_TABLE_SCHEMA = 'auth' THEN
    IF public.quiz_normalize_email(OLD.email) IS NOT DISTINCT FROM public.quiz_normalize_email(NEW.email)
      AND (OLD.email_confirmed_at IS NULL) = (NEW.email_confirmed_at IS NULL) THEN
      RETURN NEW;
    END IF;
    affected_user := NEW.id;
  ELSE
    IF OLD.user_id IS NOT DISTINCT FROM NEW.user_id
      AND public.quiz_normalize_email(OLD.email) IS NOT DISTINCT FROM public.quiz_normalize_email(NEW.email) THEN
      RETURN NEW;
    END IF;
    affected_customer := NEW.id;
  END IF;

  INSERT INTO private.quiz_edge_admission_email_epochs AS epoch (customer_id, merchant_id, revision, changed_at)
  SELECT customer.id, customer.merchant_id,
    pg_catalog.nextval('private.quiz_edge_admission_email_revision'),
    pg_catalog.clock_timestamp()
  FROM public.customers customer
  WHERE (customer.id = affected_customer OR customer.user_id = affected_user)
    AND customer.deleted_at IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.quiz_events event
      JOIN private.quiz_edge_event_manifests manifest ON manifest.event_id = event.id
      WHERE event.merchant_id = customer.merchant_id AND event.edge_admission_enabled
        AND event.mode = 'live' AND event.status IN ('scheduled', 'active')
        AND event.ends_at > pg_catalog.statement_timestamp()
    )
  ORDER BY customer.id
  ON CONFLICT (customer_id) DO UPDATE SET
    merchant_id = EXCLUDED.merchant_id,
    -- Allocate after acquiring the conflicting row lock so concurrent changes
    -- also advance the revision in their actual serialization order.
    revision = pg_catalog.nextval('private.quiz_edge_admission_email_revision'),
    changed_at = GREATEST(epoch.changed_at, pg_catalog.clock_timestamp());
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.record_quiz_edge_admission_email_change()
  FROM PUBLIC, anon, authenticated, service_role, quiz_edge_batch_worker;

CREATE TRIGGER record_quiz_edge_admission_auth_email_change
  AFTER UPDATE OF email, email_confirmed_at ON auth.users
  FOR EACH ROW WHEN (
    OLD.email IS DISTINCT FROM NEW.email
    OR (OLD.email_confirmed_at IS NULL) <> (NEW.email_confirmed_at IS NULL)
  )
  EXECUTE FUNCTION private.record_quiz_edge_admission_email_change();

CREATE TRIGGER record_quiz_edge_admission_customer_email_change
  AFTER UPDATE OF email, user_id ON public.customers
  FOR EACH ROW WHEN (OLD.email IS DISTINCT FROM NEW.email OR OLD.user_id IS DISTINCT FROM NEW.user_id)
  EXECUTE FUNCTION private.record_quiz_edge_admission_email_change();

DO $migration$
DECLARE
  subject text := pg_get_functiondef('public.get_quiz_edge_pass_subject_v1(uuid)'::regprocedure);
  source text := pg_get_functiondef('public.read_quiz_edge_source_control_v2(uuid)'::regprocedure);
  subject_email text := $old$SELECT public.quiz_normalize_email(u.email) INTO normalized_email FROM auth.users u$old$;
  subject_revision text := $new$SELECT public.quiz_normalize_email(u.email), COALESCE(epoch.revision, 0)
    INTO normalized_email, email_revision
    FROM auth.users u
    LEFT JOIN private.quiz_edge_admission_email_epochs epoch
      ON epoch.customer_id = customer.id AND epoch.merchant_id = customer.merchant_id$new$;
  subject_projection text := $old$'normalizedEmail',normalized_email);$old$;
  source_projection text := $old$'admissionAgeBlockedCustomerIds', ARRAY($old$;
  source_revision text := $new$'admissionEmailRevisionByCustomer', COALESCE((
      SELECT jsonb_object_agg(epoch.customer_id, epoch.revision)
      FROM private.quiz_edge_admission_email_epochs epoch
      JOIN public.customers customer
        ON customer.id = epoch.customer_id AND customer.merchant_id = epoch.merchant_id
      WHERE epoch.merchant_id = e.merchant_id
        -- Cover the seven-day pass lifetime and a pass signed just after the
        -- identity snapshot returned during a concurrent email change.
        AND epoch.changed_at >= statement_timestamp() - interval '8 days'
        AND e.edge_admission_enabled
    ), '{}'::jsonb),
    'admissionAgeBlockedCustomerIds', ARRAY($new$;
BEGIN
  IF strpos(subject, 'normalized_email text;') = 0 OR strpos(subject, subject_email) = 0
    OR strpos(subject, subject_projection) = 0 OR strpos(source, source_projection) = 0 THEN
    RAISE EXCEPTION 'unexpected quiz admission email projection';
  END IF;

  -- The pass subject is STABLE. Its verified identity and revision share the
  -- same database snapshot even if a profile change races signing on the web.
  subject := replace(subject, 'normalized_email text;', 'normalized_email text; email_revision bigint;');
  subject := replace(subject, subject_email, subject_revision);
  EXECUTE replace(subject, subject_projection, '''normalizedEmail'',normalized_email,''emailIdentityRevision'',email_revision);');
  EXECUTE replace(source, source_projection, source_revision);
END;
$migration$;

COMMIT;
