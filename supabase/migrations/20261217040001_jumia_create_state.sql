-- Dormant product-create handoff. No login role, exposed schema, grants,
-- worker or provider entry point. Only private owner code may use this state.
BEGIN;
CREATE SCHEMA jumia_create_private;
REVOKE ALL ON SCHEMA jumia_create_private FROM PUBLIC,anon,authenticated,service_role,authenticator,
  jumia_quota_reserver,jumia_credential_loader,jumia_preflight_worker,jumia_preflight_proof_writer;

CREATE TABLE jumia_create_private.feed_group (
  id uuid PRIMARY KEY REFERENCES public.jumia_product_export_batch_feeds ON DELETE RESTRICT,
  batch_id uuid NOT NULL REFERENCES public.jumia_product_export_batches ON DELETE RESTRICT,
  proof_id uuid NOT NULL REFERENCES jumia_pf.proof_receipt ON DELETE RESTRICT,
  frame jsonb NOT NULL CHECK (jsonb_typeof(frame)='object' AND octet_length(frame::text)<=1048576)
);
CREATE INDEX jumia_create_feed_group_batch ON jumia_create_private.feed_group(batch_id,id);

CREATE TABLE jumia_create_private.feed_member (
  feed_group_id uuid NOT NULL REFERENCES jumia_create_private.feed_group ON DELETE RESTRICT,
  item_id uuid UNIQUE NOT NULL REFERENCES public.jumia_product_export_batch_items ON DELETE RESTRICT,
  ordinal integer NOT NULL CHECK (ordinal BETWEEN 1 AND 1000),
  seller_sku text COLLATE "C" NOT NULL CHECK (octet_length(seller_sku) BETWEEN 1 AND 512),
  parent_sku text COLLATE "C" NOT NULL CHECK (octet_length(parent_sku) BETWEEN 1 AND 512),
  variation text COLLATE "C" NOT NULL CHECK (octet_length(variation) BETWEEN 1 AND 2048),
  PRIMARY KEY(feed_group_id,ordinal)
);

-- This row is initially unknown, always spent, and is not a provider receipt.
-- A separate protected receipt may attach evidence; no update/reset here.
CREATE TABLE jumia_create_private.attempt (
  feed_group_id uuid PRIMARY KEY REFERENCES jumia_create_private.feed_group ON DELETE RESTRICT,
  attempt_id uuid UNIQUE NOT NULL,
  created_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  frame jsonb NOT NULL CHECK (jsonb_typeof(frame)='object' AND octet_length(frame::text)<=1048576),
  wire_sha256 bytea NOT NULL CHECK (octet_length(wire_sha256)=32),
  attempted_at timestamptz NOT NULL CHECK (isfinite(attempted_at)),
  dispatch_before timestamptz NOT NULL CHECK (isfinite(dispatch_before) AND dispatch_before>attempted_at)
);

ALTER TABLE jumia_create_private.feed_group ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_create_private.feed_member ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_create_private.attempt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA jumia_create_private FROM PUBLIC,anon,authenticated,service_role,authenticator,
  jumia_quota_reserver,jumia_credential_loader,jumia_preflight_worker,jumia_preflight_proof_writer;

CREATE FUNCTION jumia_create_private.keep_create_evidence() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  RAISE EXCEPTION 'Immutable Jumia create evidence' USING ERRCODE='55000';
END $$;
CREATE TRIGGER keep_create_group BEFORE UPDATE OR DELETE ON jumia_create_private.feed_group
  FOR EACH ROW EXECUTE FUNCTION jumia_create_private.keep_create_evidence();
CREATE TRIGGER keep_create_member BEFORE UPDATE OR DELETE ON jumia_create_private.feed_member
  FOR EACH ROW EXECUTE FUNCTION jumia_create_private.keep_create_evidence();
CREATE TRIGGER keep_create_attempt BEFORE UPDATE OR DELETE ON jumia_create_private.attempt
  FOR EACH ROW EXECUTE FUNCTION jumia_create_private.keep_create_evidence();

CREATE FUNCTION jumia_create_private.bind_create_member() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  -- Every possible ordinal, SKU and R2 membership is prebound. New inserts
  -- cannot grow a group whose committed ordinals have all been filled.
  IF NOT EXISTS (SELECT FROM jumia_create_private.feed_group g
    JOIN public.jumia_product_export_batch_items i ON i.batch_id=g.batch_id AND i.batch_feed_id=g.id
    WHERE g.id=NEW.feed_group_id AND i.id=NEW.item_id
      AND i.seller_sku COLLATE "C"=NEW.seller_sku AND i.parent_sku COLLATE "C"=NEW.parent_sku
      AND g.frame#>>ARRAY['sellerSkus',(NEW.ordinal-1)::text]=NEW.seller_sku)
  THEN RAISE check_violation; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bind_create_member BEFORE INSERT ON jumia_create_private.feed_member
  FOR EACH ROW EXECUTE FUNCTION jumia_create_private.bind_create_member();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA jumia_create_private FROM PUBLIC,anon,authenticated,service_role,authenticator,
  jumia_quota_reserver,jumia_credential_loader,jumia_preflight_worker,jumia_preflight_proof_writer;
COMMIT;
