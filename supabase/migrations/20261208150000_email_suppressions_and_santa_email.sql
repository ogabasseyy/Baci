-- Add email suppressions table, Santa AI customer email capture, and
-- synchronize newsletter subscribe/unsubscribe RPCs with suppressions.

CREATE TABLE IF NOT EXISTS public.email_suppressions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid REFERENCES public.merchants(id) ON DELETE CASCADE,
  email text NOT NULL,
  reason text NOT NULL CHECK (
    reason IN ('hard_bounce', 'spam_complaint', 'unsubscribed', 'manual')
  ),
  source text NOT NULL DEFAULT 'system',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_suppressions_merchant_id
  ON public.email_suppressions (merchant_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_email_suppressions_scope_email
  ON public.email_suppressions (
    COALESCE(merchant_id, '00000000-0000-0000-0000-000000000000'::uuid),
    lower(email)
  );

-- Backfill pre-existing newsletter opt-outs so buyer/order segments never email
-- customers who unsubscribed before email_suppressions existed.
INSERT INTO public.email_suppressions (merchant_id, email, reason, source)
SELECT
  ns.merchant_id,
  lower(btrim(ns.email)),
  'unsubscribed',
  'newsletter_backfill'
FROM public.newsletter_subscribers AS ns
WHERE ns.status = 'unsubscribed'
  AND ns.email IS NOT NULL
  AND btrim(ns.email) <> ''
ON CONFLICT (
  COALESCE(merchant_id, '00000000-0000-0000-0000-000000000000'::uuid),
  lower(email)
)
DO NOTHING;

ALTER TABLE public.email_suppressions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Merchants can view own email suppressions"
  ON public.email_suppressions;
CREATE POLICY "Merchants can view own email suppressions"
  ON public.email_suppressions
  FOR SELECT
  TO authenticated
  USING (
    merchant_id IN (
      SELECT id FROM public.merchants WHERE user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Merchants can insert own email suppressions"
  ON public.email_suppressions;
CREATE POLICY "Merchants can insert own email suppressions"
  ON public.email_suppressions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    merchant_id IN (
      SELECT id FROM public.merchants WHERE user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Merchants can update own email suppressions"
  ON public.email_suppressions;
CREATE POLICY "Merchants can update own email suppressions"
  ON public.email_suppressions
  FOR UPDATE
  TO authenticated
  USING (
    merchant_id IN (
      SELECT id FROM public.merchants WHERE user_id = auth.uid()
    )
  )
  WITH CHECK (
    merchant_id IN (
      SELECT id FROM public.merchants WHERE user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Merchants can delete own email suppressions"
  ON public.email_suppressions;
CREATE POLICY "Merchants can delete own email suppressions"
  ON public.email_suppressions
  FOR DELETE
  TO authenticated
  USING (
    merchant_id IN (
      SELECT id FROM public.merchants WHERE user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Service role full access to email suppressions"
  ON public.email_suppressions;
CREATE POLICY "Service role full access to email suppressions"
  ON public.email_suppressions
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

ALTER TABLE public.santa_interactions
  ADD COLUMN IF NOT EXISTS customer_email text;

CREATE INDEX IF NOT EXISTS idx_santa_interactions_merchant_email
  ON public.santa_interactions (merchant_id, lower(customer_email))
  WHERE customer_email IS NOT NULL;

CREATE OR REPLACE FUNCTION public.subscribe_newsletter(
  p_email text,
  p_merchant_id uuid DEFAULT NULL,
  p_source text DEFAULT 'widget'
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_email text := lower(trim(p_email));
  v_source text := COALESCE(NULLIF(trim(p_source), ''), 'widget');
  v_id uuid;
  v_status text;
BEGIN
  IF v_email IS NULL OR v_email = '' THEN
    RAISE EXCEPTION 'email_required';
  END IF;

  IF v_source NOT IN ('widget', 'footer', 'checkout', 'popup', 'santa') THEN
    v_source := 'widget';
  END IF;

  -- Clear prior self-service unsubscribes when the subscriber explicitly opts back in,
  -- while preserving hard_bounce / spam_complaint / manual suppressions.
  DELETE FROM public.email_suppressions
  WHERE lower(email) = v_email
    AND reason = 'unsubscribed'
    AND (
      (p_merchant_id IS NULL AND merchant_id IS NULL)
      OR (p_merchant_id IS NOT NULL AND merchant_id = p_merchant_id)
    );

  SELECT id, status
    INTO v_id, v_status
  FROM public.newsletter_subscribers
  WHERE email = v_email
    AND (
      (p_merchant_id IS NULL AND merchant_id IS NULL)
      OR (p_merchant_id IS NOT NULL AND merchant_id = p_merchant_id)
    )
  LIMIT 1;

  IF v_id IS NOT NULL THEN
    IF v_status = 'unsubscribed' THEN
      UPDATE public.newsletter_subscribers
      SET
        status = 'subscribed',
        resubscribed_at = now(),
        unsubscribed_at = NULL,
        source = v_source,
        updated_at = now()
      WHERE id = v_id;
      RETURN 'resubscribed';
    END IF;

    UPDATE public.newsletter_subscribers
    SET updated_at = now()
    WHERE id = v_id;

    RETURN 'already_subscribed';
  END IF;

  INSERT INTO public.newsletter_subscribers (
    email,
    merchant_id,
    source,
    status,
    subscribed_at,
    updated_at
  ) VALUES (
    v_email,
    p_merchant_id,
    v_source,
    'subscribed',
    now(),
    now()
  );

  RETURN 'subscribed';
END;
$$;

REVOKE ALL ON FUNCTION public.subscribe_newsletter(text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.subscribe_newsletter(text, uuid, text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.unsubscribe_newsletter(
  p_email text,
  p_merchant_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_email text := lower(trim(p_email));
  v_updated integer;
BEGIN
  IF v_email IS NULL OR v_email = '' THEN
    RAISE EXCEPTION 'email_required';
  END IF;

  UPDATE public.newsletter_subscribers
  SET
    status = 'unsubscribed',
    unsubscribed_at = now(),
    updated_at = now()
  WHERE email = v_email
    AND (
      (p_merchant_id IS NULL AND merchant_id IS NULL)
      OR (p_merchant_id IS NOT NULL AND merchant_id = p_merchant_id)
    );

  GET DIAGNOSTICS v_updated = ROW_COUNT;

  INSERT INTO public.email_suppressions (
    merchant_id,
    email,
    reason,
    source
  ) VALUES (
    p_merchant_id,
    v_email,
    'unsubscribed',
    'unsubscribe_rpc'
  )
  ON CONFLICT (
    COALESCE(merchant_id, '00000000-0000-0000-0000-000000000000'::uuid),
    lower(email)
  )
  DO UPDATE SET
    reason = CASE
      WHEN public.email_suppressions.reason = 'unsubscribed' THEN EXCLUDED.reason
      ELSE public.email_suppressions.reason
    END,
    source = CASE
      WHEN public.email_suppressions.reason = 'unsubscribed' THEN EXCLUDED.source
      ELSE public.email_suppressions.source
    END,
    updated_at = now();

  RETURN v_updated > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.unsubscribe_newsletter(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.unsubscribe_newsletter(text, uuid) TO anon, authenticated;
