-- Remember only a digest of the suppressed request and its original row.
-- Deleting the original also removes its receipts. No API roles have access.
CREATE TABLE IF NOT EXISTS private.negotiation_retry_receipts (
  request_digest bytea PRIMARY KEY,
  original_id uuid NOT NULL REFERENCES public.negotiation_requests(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS negotiation_retry_receipts_original_idx
  ON private.negotiation_retry_receipts (original_id);
ALTER TABLE private.negotiation_retry_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.negotiation_retry_receipts FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS deny_client_receipts ON private.negotiation_retry_receipts;
CREATE POLICY deny_client_receipts ON private.negotiation_retry_receipts
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

CREATE OR REPLACE FUNCTION private.guard_mobile_negotiation_retry_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  matched_id uuid;
  receipt_key bytea;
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

  -- Bind the retry to every submitted identity, offer and proof field. A
  -- changed request cannot consume a receipt merely by reusing an ID.
  receipt_key := sha256(convert_to(jsonb_build_array(
    NEW.id, NEW.session_id, NEW.merchant_id, NEW.customer_id, NEW.customer_phone,
    NEW.customer_email, NEW.type, NEW.offered_price, NEW.item_info,
    NEW.cart_snapshot, NEW.evidence_url
  )::text, 'UTF8'));
  IF EXISTS (
    SELECT FROM private.negotiation_retry_receipts WHERE request_digest = receipt_key
  ) THEN
    RETURN NULL;
  END IF;

  SELECT r.id INTO matched_id FROM public.negotiation_requests r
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
    ORDER BY (r.id = NEW.id) DESC, r.created_at, r.id
    LIMIT 1 FOR KEY SHARE OF r;

  IF FOUND THEN
    IF matched_id <> NEW.id THEN
      INSERT INTO private.negotiation_retry_receipts (request_digest, original_id)
      VALUES (receipt_key, matched_id)
      ON CONFLICT (request_digest) DO NOTHING;
    END IF;
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_mobile_negotiation_retry_v1()
  FROM PUBLIC, anon, authenticated;
