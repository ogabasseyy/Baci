-- The storefront uses INSERT without RETURNING. Suppress retries before the
-- AFTER INSERT webhook, without exposing other customers' rows to the client.
CREATE INDEX IF NOT EXISTS negotiation_mobile_pending_recent_idx
  ON public.negotiation_requests (merchant_id, created_at DESC)
  WHERE status = 'pending' AND session_id LIKE 'mobile-%';

CREATE OR REPLACE FUNCTION private.guard_mobile_negotiation_retry_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  merchant_prefix text := NEW.merchant_id::text || '/';
BEGIN
  -- BEFORE triggers run before WITH CHECK. Leave invalid identities to RLS.
  IF NEW.session_id IS NULL OR NEW.session_id NOT LIKE 'mobile-%'
    OR NEW.status IS DISTINCT FROM 'pending'
    OR (NEW.customer_id IS NOT NULL AND NEW.customer_id IS DISTINCT FROM auth.uid())
  THEN
    RETURN NEW;
  END IF;

  -- Serialize overlapping uploads even when legacy clients regenerate IDs.
  -- A separate SELECT after the lock sees the winner under READ COMMITTED.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    pg_catalog.jsonb_build_array('negotiation', NEW.merchant_id, NEW.customer_id,
      NEW.customer_phone, NEW.customer_email)::text, 0));

  IF EXISTS (
    SELECT 1 FROM public.negotiation_requests r
    WHERE r.merchant_id = NEW.merchant_id
      AND r.customer_id IS NOT DISTINCT FROM NEW.customer_id
      AND r.customer_phone IS NOT DISTINCT FROM NEW.customer_phone
      AND r.customer_email IS NOT DISTINCT FROM NEW.customer_email
      AND r.type = NEW.type AND r.offered_price = NEW.offered_price
      AND r.item_info IS NOT DISTINCT FROM NEW.item_info
      AND r.cart_snapshot IS NOT DISTINCT FROM NEW.cart_snapshot
      AND (
        -- A lost response may be retried even after the merchant has acted.
        (r.id = NEW.id AND r.session_id = NEW.session_id
          AND r.evidence_url IS NOT DISTINCT FROM NEW.evidence_url)
        OR (
          r.id <> NEW.id AND r.status = 'pending' AND r.session_id LIKE 'mobile-%'
          AND r.created_at BETWEEN statement_timestamp() - interval '2 minutes'
                               AND clock_timestamp()
          AND NEW.evidence_url IS NOT NULL
          AND (
            r.evidence_url = NEW.evidence_url
            OR (
              starts_with(NEW.evidence_url, merchant_prefix)
              AND starts_with(r.evidence_url, merchant_prefix)
              AND EXISTS (
                SELECT 1 FROM storage.objects a
                JOIN storage.objects b ON b.bucket_id = a.bucket_id
                  AND b.name = NEW.evidence_url
                WHERE a.bucket_id = 'negotiation-evidence' AND a.name = r.evidence_url
                  AND nullif(a.metadata->>'eTag', '') = b.metadata->>'eTag'
                  AND a.metadata->>'size' = b.metadata->>'size'
              )
            )
          )
        )
      )
  ) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_mobile_negotiation_retry_v1()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS guard_mobile_negotiation_retry ON public.negotiation_requests;
CREATE TRIGGER guard_mobile_negotiation_retry
BEFORE INSERT ON public.negotiation_requests
FOR EACH ROW EXECUTE FUNCTION private.guard_mobile_negotiation_retry_v1();
