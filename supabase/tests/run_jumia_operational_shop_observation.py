"""Synthetic shop observation contracts on a fresh Unix-socket PostgreSQL."""

import json
import os
from pathlib import Path
import select
import subprocess
import tempfile
from uuid import uuid4


HERE = Path(__file__).resolve().parent
MIGRATIONS = HERE.parent / "migrations"


def truncated_incarnation(sql):
    m, i, a, s = [str(uuid4()) for _ in range(4)]
    insert = f"""INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
      is_active,connection_method,jumia_authorization_id)
      VALUES('{i}','{m}','jumia','{s}','market-ng','NG',true,'self_authorization','{a}');"""
    sql(f"""
        BEGIN;
        TRUNCATE public.marketplace_integrations;
        INSERT INTO public.merchants(id,plan_tier) VALUES('{m}','pro');
        INSERT INTO public.jumia_authorizations(id,merchant_id,token_expires_at,rotation_version)
          VALUES('{a}','{m}',clock_timestamp()+interval '1 hour',1);
        DO $test$
        DECLARE scope jsonb:=jsonb_build_object('merchantId','{m}','integrationId','{i}','shopId','{s}',
            'environment','staging','connectionType','self_authorization','authorizationId','{a}',
            'grantRevision','1','countryCode','NG','marketplaceKey','market-ng');
          permit jsonb; proof uuid; t bigint; old_stamp text;
        BEGIN
          {insert}
          SELECT xmin::text||':'||ctid::text INTO old_stamp FROM public.marketplace_integrations WHERE id='{i}';
          permit:=jumia_operational_private.open_observation(scope);
          proof:=(permit->>'leaseId')::uuid;
          t:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
          ASSERT jumia_operational_private.record_observation(jsonb_build_object(
            'leaseId',proof,'scope',scope,'shopId','{s}','orderCountries','["NG"]'::jsonb,'stockMarketplace',null,
            'observedAt',t,'expiresAt',t+5000));
          ASSERT jumia_operational_private.read_observation(proof,scope) IS NOT NULL;
          TRUNCATE public.marketplace_integrations;
          {insert}
          ASSERT (SELECT xmin::text||':'||ctid::text=old_stamp FROM public.marketplace_integrations WHERE id='{i}'),
            'physical incarnation test did not recreate the same xmin and ctid';
          ASSERT floor(extract(epoch FROM clock_timestamp())*1000)<t+5000, 'incarnation fixture expired before the check';
          ASSERT jumia_operational_private.read_observation(proof,scope) IS NULL,
            'same xmin/ctid after relation replacement revived observation';
        END $test$;
        ROLLBACK;
    """)
    print("Same-transaction relation replacement reused xmin and ctid but did not revive SA evidence")


def race(sql, psql, env):
    m, i, a, s = [str(uuid4()) for _ in range(4)]
    scope = f"""jsonb_build_object('merchantId','{m}','integrationId','{i}','shopId','{s}',
        'environment','staging','connectionType','self_authorization','authorizationId','{a}',
        'grantRevision','1','countryCode','NG','marketplaceKey','market-ng')"""
    permit = json.loads(sql(f"""
        INSERT INTO public.merchants(id,plan_tier) VALUES('{m}','pro');
        INSERT INTO public.jumia_authorizations(id,merchant_id,token_expires_at,rotation_version)
          VALUES('{a}','{m}',clock_timestamp()+interval '1 hour',1);
        INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
          is_active,connection_method,jumia_authorization_id)
          VALUES('{i}','{m}','jumia','{s}','market-ng','NG',true,'self_authorization','{a}');
        SELECT jumia_operational_private.open_observation({scope});
    """))
    proof = permit["leaseId"]
    seal = f"""SELECT jumia_operational_private.record_observation(jsonb_build_object(
        'leaseId','{proof}','scope',{scope},'shopId','{s}','orderCountries','["NG"]'::jsonb,
        'stockMarketplace',null,'observedAt',t,'expiresAt',least(t+5000,{permit["expiresAt"]})))
        FROM (SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint t) c;"""
    read = f"SELECT jumia_operational_private.read_observation('{proof}',{scope}) IS NOT NULL;"
    write = f"UPDATE public.jumia_authorizations SET token_expires_at=token_expires_at WHERE id='{a}';"

    def query(session, statement):
        session.stdin.write(statement + "\n")
        session.stdin.flush()
        if not select.select([session.stdout], [], [], 5)[0]:
            session.kill()
            raise RuntimeError("fixture session failed to acknowledge")
        return session.stdout.readline().strip()

    def finish(session, disposition):
        session.stdin.write(disposition + "\n")
        session.stdin.close()
        assert session.wait(timeout=5) == 0

    with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env) as writer:
        assert query(writer, "BEGIN; " + seal) == "t"
        sql(seal, expected="f")
        finish(writer, "COMMIT;")
    sql(seal, expected="f")
    with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env) as reader:
        assert query(reader, "BEGIN; " + read) == "t"
        blocked = subprocess.run(psql, text=True, env=env, capture_output=True, timeout=5,
                                 input="SET lock_timeout='100ms'; " + write)
        assert blocked.returncode != 0 and "lock timeout" in blocked.stderr, blocked.stderr
        finish(reader, "COMMIT;")
    with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env) as writer:
        assert query(writer, "BEGIN; " + write + " SELECT 'pinned';") == "pinned"
        sql(read, expected="f")
        finish(writer, "ROLLBACK;")
    sql(read, expected="t")
    sql(write)
    sql(read, expected="f")
    print("Separate sessions: one seal; read pins grant; writer-first holds; rollback restores; committed revision-write revokes")

    permit = json.loads(sql(f"SELECT jumia_operational_private.open_observation({scope});"))
    proof = permit["leaseId"]
    expiry = sql(f"""SELECT (case when jumia_operational_private.record_observation(jsonb_build_object(
        'leaseId','{proof}','scope',{scope},'shopId','{s}','orderCountries','["NG"]'::jsonb,
        'stockMarketplace',null,'observedAt',t,'expiresAt',t+1000)) then t+1000 end)
        FROM (SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint t) c;""")
    assert expiry.isdigit(), expiry
    sql(f"""SELECT pg_sleep_until(to_timestamp({expiry}/1000.0));
      SELECT jumia_operational_private.read_observation('{proof}',{scope}) IS NULL;""", expected="t")
    print("Evidence expired independently of the opening permit's later deadline")


def main():
    if not __debug__:
        raise RuntimeError("Run without Python optimization so assertions are enabled")
    env = {key: value for key, value in os.environ.items() if not key.startswith("PG")}
    with tempfile.TemporaryDirectory(prefix="jumia-shops-", dir="/tmp") as socket:
        data = socket + "/db"
        subprocess.run(["initdb", "-D", data, "-A", "trust", "-U", "postgres", "--no-locale", "-E", "UTF8"],
                       check=True, env=env, stdout=subprocess.DEVNULL)
        ctl = ["pg_ctl", "-D", data, "-w"]
        subprocess.run(ctl + ["start", "-l", socket + "/postgres.log",
                              "-o", f"-k {socket} -c listen_addresses='' -c statement_timeout=8s"], check=True, env=env)
        try:
            psql = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-U", "postgres", "-d", "postgres"]

            def sql(statement, expected=None):
                result = subprocess.check_output(psql, input=statement, env=env, text=True, timeout=10).strip()
                if expected is not None:
                    assert result.lstrip("\n") == expected, result
                return result

            subprocess.run(psql + ["-f", HERE / "jumia_order_scheduler_storage_fixture.inc.sql"],
                           check=True, env=env, timeout=10)
            sql("""
                CREATE ROLE jumia_order_scheduler;
                ALTER TABLE public.marketplace_integrations
                  ADD COLUMN access_token text, ADD COLUMN refresh_token text, ADD COLUMN token_expires_at timestamptz;
                ALTER TABLE public.marketplace_integrations DROP CONSTRAINT marketplace_integrations_merchant_id_fkey;
                ALTER TABLE public.marketplace_integrations ADD FOREIGN KEY (merchant_id)
                  REFERENCES public.merchants(id) ON DELETE CASCADE;
            """)
            sources = [MIGRATIONS / "20261203172000_jumia_operational_oauth_family.sql"]
            observation = MIGRATIONS / "20261203183000_jumia_operational_shop_observation.sql"
            if observation.exists():
                sources.append(observation)
            for source in [*sources, HERE / "jumia_operational_shop_observation.sql"]:
                subprocess.run(psql + ["-f", source], check=True, env=env, timeout=10)
            truncated_incarnation(sql)
            race(sql, psql, env)
        finally:
            subprocess.run(ctl + ["stop", "-m", "fast"], check=True, env=env)


if __name__ == "__main__":
    main()
