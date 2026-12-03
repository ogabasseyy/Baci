-- Record hard-deleted customer IDs so edge quiz privacy sync can revoke
-- materialized Cloudflare results and leaderboard identities after
-- delete_current_storefront_account() or admin hard-deletes remove the
-- authoritative public.customers row.

CREATE TABLE IF NOT EXISTS public.quiz_deleted_customer_tombstones (
  customer_id uuid NOT NULL,
  merchant_id uuid NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, customer_id)
);

CREATE INDEX IF NOT EXISTS idx_quiz_deleted_customer_tombstones_merchant_deleted_at
  ON public.quiz_deleted_customer_tombstones (merchant_id, deleted_at, customer_id);

ALTER TABLE public.quiz_deleted_customer_tombstones ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.record_quiz_deleted_customer_tombstone()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.merchant_id IS NOT NULL THEN
    INSERT INTO public.quiz_deleted_customer_tombstones (
      customer_id,
      merchant_id,
      deleted_at
    )
    VALUES (
      OLD.id,
      OLD.merchant_id,
      COALESCE(OLD.deleted_at, now())
    )
    ON CONFLICT (merchant_id, customer_id)
    DO UPDATE SET deleted_at = EXCLUDED.deleted_at;
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.record_quiz_deleted_customer_tombstone() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_record_quiz_deleted_customer_tombstone ON public.customers;

CREATE TRIGGER trg_record_quiz_deleted_customer_tombstone
  BEFORE DELETE ON public.customers
  FOR EACH ROW
  EXECUTE FUNCTION public.record_quiz_deleted_customer_tombstone();
