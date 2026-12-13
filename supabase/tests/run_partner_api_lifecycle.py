#!/usr/bin/env python3
"""Run partner route handlers through Supabase-js, PostgREST and the Baci order writer."""

from base64 import urlsafe_b64encode
from contextlib import contextmanager
import hashlib
import hmac
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import time
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import urlopen

from run_partner_order_real_storefront_writer import ROOT, SQL_TESTS, definition, migration, partner_schema_sql


DATABASE_PORT = '55469'
FIXTURE_PROOF_KEY = 'baci-fixture-partner-lifecycle-local-proof-only'
TEST_FILES = [
    'src/app/api/partners/v1/partner-lifecycle.test.ts',
    'src/app/api/partners/v1/partner-credit-lifecycle.test.ts',
    'src/app/api/partners/v1/orders/[orderId]/installments/route.test.ts',
]


def fixture_jwt(secret, role):
    def encode(value):
        return urlsafe_b64encode(value).rstrip(b'=')

    header = encode(b'{"typ":"JWT","alg":"HS256"}')
    payload = encode(json.dumps({'role': role, 'exp': int(time.time()) + 300}).encode())
    data = header + b'.' + payload
    signature = hmac.new(secret.encode(), data, hashlib.sha256).digest()
    return (data + b'.' + encode(signature)).decode()


def partner_credit_migration_sql():
    tests = ROOT / 'supabase/tests'
    lock_checks = '''
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_locks WHERE pid = pg_backend_pid() AND granted
        AND relation = 'private.accepted_partner_orders'::regclass
        AND mode = 'ShareUpdateExclusiveLock'
      ) OR EXISTS (
        SELECT 1 FROM pg_locks WHERE pid = pg_backend_pid() AND granted
        AND relation = 'private.accepted_partner_orders'::regclass
        AND mode IN ('ShareLock', 'ShareRowExclusiveLock', 'ExclusiveLock', 'AccessExclusiveLock')
      ) THEN
        RAISE EXCEPTION 'Partner credit validation did not use a write-compatible lock';
      END IF;
      IF (SELECT count(*) FROM pg_constraint
          WHERE conrelid = 'private.accepted_partner_orders'::regclass AND convalidated
            AND conname IN ('accepted_partner_order_submission_fk',
              'accepted_partner_order_prepaid_fk', 'accepted_partner_order_prepaid_key_matches')) <> 3 THEN
        RAISE EXCEPTION 'Partner credit constraints were not all validated before cutover';
      END IF;
      RAISE NOTICE 'Partner credit validation permits concurrent writes';
    END;
    $$;
    '''
    return [
        (tests / 'partner_credit_migration_seed.sql').read_text(),
        f"BEGIN;\n{migration('20261204151100')}\nCOMMIT;",
        f"BEGIN;\n{migration('20261204151200')}\nCOMMIT;",
        f"BEGIN;\n{migration('20261204151300')}\n{lock_checks}\nCOMMIT;",
        migration('20261204151400'),
        migration('20261204151400'),  # An already-built concurrent index is safe to retry.
        f"BEGIN;\n{migration('20261204151500')}\nCOMMIT;",
        migration('20261204151600'),
        migration('20261204151700'),
        f"BEGIN;\n{migration('20261204151800')}\nCOMMIT;",
        f"BEGIN;\n{migration('20261204151900')}\nCOMMIT;",
        migration('20261204152000'),
        migration('20261205084138'),
        migration('20261205091322'),
        (tests / 'partner_credit_migration_assertions.sql').read_text(),
    ]


def seed_fixture(directory):
    writer_fixture = (SQL_TESTS / 'partner_order_real_storefront_writer.sql').read_text()
    seed = writer_fixture.split('BEGIN;\n', 1)[1].split('\nDO $$', 1)[0]
    piggyvest_accounts = migration('20261128120000')
    piggyvest_request_table = piggyvest_accounts[
        piggyvest_accounts.index('CREATE TABLE IF NOT EXISTS public.piggyvest_order_account_requests'):
        piggyvest_accounts.index('-- Settlement ledger:')
    ]
    sql = '\n'.join([
        *partner_schema_sql(),
        """
        CREATE SCHEMA extensions;
        CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
        CREATE SCHEMA vault;
        CREATE TABLE vault.decrypted_secrets (name text, decrypted_secret text);
        CREATE ROLE baci_fixture_api LOGIN NOINHERIT;
        GRANT anon, authenticated, service_role TO baci_fixture_api;
        ALTER TABLE public.products ADD COLUMN weight_value numeric DEFAULT 500,
          ADD COLUMN weight_unit text DEFAULT 'g', ADD COLUMN dimensions jsonb;
        GRANT SELECT (id, merchant_id, name, weight_value, weight_unit, dimensions, vat_category_code, vat_rate)
          ON public.products TO anon;
        GRANT SELECT (id, vat_registration_status) ON public.merchants TO anon;
        """,
        f"INSERT INTO vault.decrypted_secrets VALUES ('service_role_key', '{FIXTURE_PROOF_KEY}');",
        f"BEGIN;\n{seed}\nCOMMIT;",
        (ROOT / 'supabase/tests/partner_api_lifecycle_fulfillment_fixture.sql').read_text(),
        migration('20261114100000'),
        (ROOT / 'supabase/tests/partner_credit_settlement_fixture.sql').read_text(),
        migration('20260721093205'),
        migration('20260805173100'),
        migration('20260808090000'),
        migration('20260808093000'),
        migration('20260903215400'),
        migration('20260928183650'),
        migration('20260928182000'),
        migration('20260928182700'),
        migration('20260928183100'),
        definition(migration('20261125191500'), 'CREATE OR REPLACE FUNCTION private.credit_direct_net_payable('),
        definition(migration('20261125191500'), 'CREATE OR REPLACE FUNCTION public.create_payment_transaction('),
        '''REVOKE ALL ON FUNCTION public.create_payment_transaction(uuid,uuid,numeric,text,text,text,numeric,numeric,text,text,text,jsonb)
          FROM PUBLIC, anon, authenticated;
          GRANT EXECUTE ON FUNCTION public.create_payment_transaction(uuid,uuid,numeric,text,text,text,numeric,numeric,text,text,text,jsonb)
          TO service_role;''',
        *partner_credit_migration_sql(),
        piggyvest_request_table,
        definition(piggyvest_accounts, 'CREATE OR REPLACE FUNCTION public.file_piggyvest_order_inflow_review('),
        definition(piggyvest_accounts, 'CREATE OR REPLACE FUNCTION public.attach_piggyvest_order_account('),
        definition(piggyvest_accounts, 'CREATE OR REPLACE FUNCTION public.claim_piggyvest_order_account_inflow('),
        (ROOT / 'supabase/tests/partner_piggyvest_installments_fixture.sql').read_text(),
        definition(migration('20260723000002'), 'CREATE OR REPLACE FUNCTION public.record_merchant_settlement_v2('),
        '''REVOKE ALL ON FUNCTION public.record_merchant_settlement_v2(uuid,text,uuid,text,text,numeric,numeric,numeric,text,jsonb,text)
          FROM PUBLIC, anon, authenticated;
          GRANT EXECUTE ON FUNCTION public.record_merchant_settlement_v2(uuid,text,uuid,text,text,numeric,numeric,numeric,text,jsonb,text)
          TO service_role;''',
        migration('20261128190000'),
        migration('20261205110859'),
        migration('20261205110907'),
        migration('20261212014900'),
        migration('20261212024500'),
        migration('20261212030500'),
        migration('20261212062500'),
    ])
    subprocess.run(
        ['psql', '-Xq', '-v', 'ON_ERROR_STOP=1', '-h', str(directory), '-p', DATABASE_PORT,
         '-U', 'postgres', '-d', 'postgres'],
        input=sql, text=True, check=True,
    )


@contextmanager
def database(directory):
    data = str(directory / 'data')
    subprocess.run(
        ['initdb', '-D', data, '-U', 'postgres', '--auth=trust', '--no-locale'],
        stdout=subprocess.DEVNULL, check=True,
    )
    subprocess.run(
        ['pg_ctl', '-D', data, '-l', str(directory / 'postgres.log'),
         '-o', f"-h '' -k '{directory}' -p {DATABASE_PORT}", '-w', 'start'],
        stdout=subprocess.DEVNULL, check=True,
    )
    try:
        seed_fixture(directory)
        yield
    finally:
        subprocess.run(
            ['pg_ctl', '-D', data, '-m', 'fast', '-w', 'stop'],
            stdout=subprocess.DEVNULL, check=True,
        )


@contextmanager
def postgrest(directory, jwt_secret):
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        port = listener.getsockname()[1]
    base = f'http://127.0.0.1:{port}'
    query = urlencode({'host': str(directory), 'port': DATABASE_PORT})
    env = {
        'PATH': os.environ['PATH'],
        'PGRST_DB_URI': f'postgresql://baci_fixture_api@/postgres?{query}',
        'PGRST_DB_SCHEMAS': 'public',
        'PGRST_DB_ANON_ROLE': 'anon',
        'PGRST_SERVER_HOST': '127.0.0.1',
        'PGRST_SERVER_PORT': str(port),
        'PGRST_JWT_SECRET': jwt_secret,
    }
    log_path = directory / 'postgrest.log'
    with log_path.open('w') as log, subprocess.Popen(
        ['postgrest'], env=env, stdout=log, stderr=subprocess.STDOUT,
    ) as process:
        try:
            for _ in range(50):
                if process.poll() is not None:
                    break
                try:
                    with urlopen(base, timeout=0.5) as response:
                        if response.status == 200:
                            break
                except (URLError, TimeoutError):
                    time.sleep(0.1)
            else:
                raise RuntimeError(f'PostgREST did not become ready:\n{log_path.read_text()}')
            if process.poll() is not None:
                raise RuntimeError(f'PostgREST exited:\n{log_path.read_text()}')
            yield base
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=5)


def run():
    jwt_secret = secrets.token_hex(32)
    with tempfile.TemporaryDirectory(prefix='baci-partner-api-') as temporary:
        directory = Path(temporary)
        with database(directory), postgrest(directory, jwt_secret) as base:
            env = {
                **os.environ,
                'BACI_PARTNER_LIFECYCLE_SOCKET': str(directory),
                'BACI_PARTNER_LIFECYCLE_PORT': DATABASE_PORT,
                'NEXT_PUBLIC_SUPABASE_URL': base,
                'NEXT_PUBLIC_SUPABASE_ANON_KEY': fixture_jwt(jwt_secret, 'anon'),
                'BACI_PARTNER_LIFECYCLE_STAFF_JWT': fixture_jwt(jwt_secret, 'authenticated'),
                'BACI_PARTNER_LIFECYCLE_PAYMENT_JWT': fixture_jwt(jwt_secret, 'service_role'),
                'SUPABASE_SERVICE_ROLE_KEY': FIXTURE_PROOF_KEY,
                'SUPABASE_JWT_SECRET': jwt_secret,
                'SUPABASE_AGENTIC_JWT_PRIVATE_JWK': '',
                'PIGGYVEST_SECRET_KEY': 'fixture-not-a-provider-key',
                'PIGGYVEST_KILL_SWITCH': 'false',
            }
            subprocess.run(
                [str(ROOT / 'node_modules/.bin/vitest'), 'run', '--root', 'apps/web', '--no-file-parallelism', *TEST_FILES],
                cwd=ROOT, env=env, check=True,
            )


if __name__ == '__main__':
    run()
