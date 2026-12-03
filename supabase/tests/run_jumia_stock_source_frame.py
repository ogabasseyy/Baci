"""Run the stock source-frame contract in a new socket-only local cluster."""
import os
from pathlib import Path
import subprocess
import tempfile

from run_jumia_request_quota import (
    FIXTURE,
    MIGRATION,
    SETTLEMENT_MIGRATION,
    STOCK_MIGRATION,
    TARGET_FENCE_MIGRATION,
    TRANSACTION_MIGRATION,
)

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent / "migrations/20261203181000_jumia_stock_source_frame.sql"
OAUTH = HERE.parent / "migrations/20261203172000_jumia_operational_oauth_family.sql"
HANDOFF = HERE.parent / "migrations/20261203182000_jumia_stock_commit_handoff.sql"
CATALOG = """
CREATE ROLE jumia_order_scheduler;
CREATE ROLE jumia_preflight_worker;
CREATE ROLE jumia_preflight_proof_writer;
CREATE ROLE jumia_preflight_credential_reader;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY,instance_id uuid,aud text,role text,email text,
  created_at timestamptz,updated_at timestamptz,raw_app_meta_data jsonb,raw_user_meta_data jsonb);
CREATE TABLE public.merchants(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users,email text,business_name text,slug text,
  plan_tier text,premium_features jsonb);
CREATE SCHEMA private;
CREATE FUNCTION private.merchant_has_marketplace_sync_v1(uuid,timestamptz)
RETURNS boolean LANGUAGE sql AS
  'SELECT plan_tier=''pro'' FROM public.merchants WHERE id=$1';
ALTER TABLE public.jumia_authorizations ADD PRIMARY KEY(id),ADD COLUMN merchant_id uuid REFERENCES public.merchants,
  ADD COLUMN client_key_hash text,ADD COLUMN credential_ciphertext text,ADD COLUMN token_expires_at timestamptz,
  ADD COLUMN rotation_version bigint;
CREATE TABLE public.marketplace_integrations(id uuid PRIMARY KEY,merchant_id uuid REFERENCES public.merchants,
  platform text,shop_id text,connection_method text,marketplace_key text,country_code text,is_active boolean,
  jumia_authorization_id uuid REFERENCES public.jumia_authorizations,sync_config jsonb,
  access_token text,refresh_token text,token_expires_at timestamptz);
CREATE TABLE public.products(id uuid PRIMARY KEY,merchant_id uuid REFERENCES public.merchants,name text,price numeric,
  stock integer,stock_quantity integer);
CREATE TABLE public.product_variants(id uuid PRIMARY KEY,merchant_id uuid REFERENCES public.merchants,
  product_id uuid REFERENCES public.products,stock_quantity integer NOT NULL);
CREATE TABLE public.jumia_product_mappings(id uuid PRIMARY KEY,merchant_id uuid REFERENCES public.merchants,
  product_id uuid REFERENCES public.products,variant_id uuid REFERENCES public.product_variants,jumia_sku text,
  jumia_shop_id text,marketplace_key text,jumia_seller_sku text,jumia_product_id text,sync_status text,
  is_active boolean,sync_inventory boolean);
"""


def main():
    env = {key: value for key, value in os.environ.items() if not key.startswith("PG")}
    with tempfile.TemporaryDirectory(prefix="jumia-source-", dir="/tmp") as socket:
        data = socket + "/db"
        subprocess.run(["initdb", "-D", data, "-U", "postgres", "-A", "trust", "--no-locale", "-E", "UTF8"],
                       env=env, check=True, stdout=subprocess.DEVNULL)
        ctl = ["pg_ctl", "-D", data, "-w"]
        subprocess.run(ctl + ["start", "-l", socket + "/pg.log", "-o", f"-k {socket} -c listen_addresses=''"],
                       env=env, check=True)
        try:
            def sql(statement):
                subprocess.run(["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket,
                                "-U", "postgres", "-d", "postgres"], input=statement,
                               text=True, env=env, check=True, timeout=20)

            sql(FIXTURE + CATALOG)
            for migration in (MIGRATION, TRANSACTION_MIGRATION, STOCK_MIGRATION, OAUTH, SETTLEMENT_MIGRATION,
                              TARGET_FENCE_MIGRATION, SOURCE, HANDOFF):
                sql(migration.read_text())
            sql((HERE / "jumia_stock_source_frame.sql").read_text())
            handoff = (HERE / "jumia_stock_commit_handoff.sql").read_text()
            sql(handoff)
            # Separate psql sessions: the worker sees neither the provisional
            # receipt nor a wire acknowledgement from the committed winner.
            sql("SET test.jumia_stock_verify_commit='on';\n" + handoff)
            sql("""
                DO $$ DECLARE b jumia_stock_private.batch; r jumia_stock_private.dispatch_receipt;
                  n numeric:=floor(extract(epoch FROM clock_timestamp()));
                BEGIN
                  SELECT * INTO STRICT r FROM jumia_stock_private.dispatch_receipt;
                  SELECT * INTO STRICT b FROM jumia_stock_private.batch WHERE id=r.batch_id;
                  ASSERT b.state='unknown' AND b.attempt_id=r.attempt_id;
                  ASSERT jumia_stock_private.commit_source_stock_attempt(b.id,b.lease_id,b.proof_id,
                    r.authority_id,gen_random_uuid(),n,n+15,encode(r.wire_sha256,'hex')) IS NULL,
                    'lost commit response must not dispatch again in another connection';
                  ASSERT (SELECT count(*)=1 FROM jumia_stock_private.dispatch_receipt);
                  ASSERT (SELECT count(*)=1 FROM jumia_quota_private.slots);
                END $$;
                SELECT 'ok - committed attempt remains held after a discarded ACK across separate connections';
            """)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], env=env, check=True)


if __name__ == "__main__":
    main()
