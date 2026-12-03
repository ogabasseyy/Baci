"""Run the synthetic scheduler storage contract on a fresh private Unix socket."""
import os
from pathlib import Path
import subprocess
import tempfile
from uuid import uuid4


HERE = Path(__file__).resolve().parent
MIGRATION = HERE.parent / 'migrations/20261203114545_jumia_order_scheduler_storage.sql'


def conflicting_sessions(psql, env):
    """Hold tenant A's uncommitted insert while B tries the same global ID."""
    def sql(statement):
        return subprocess.check_output(psql, env=env, text=True, input=statement,
                                       timeout=8).strip()

    def seed():
        merchant, grant, integration, lease, order = [str(uuid4()) for _ in range(5)]
        sql(f"""
          INSERT INTO public.merchants(id,plan_tier) VALUES('{merchant}','pro');
          INSERT INTO public.jumia_authorizations(id,merchant_id,token_expires_at,rotation_version)
            VALUES('{grant}','{merchant}',clock_timestamp()+interval '1 hour',1);
          INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
            is_active,connection_method,jumia_authorization_id,last_sync_at) VALUES('{integration}','{merchant}','jumia','shop','market','NG',
            true,'self_authorization','{grant}',clock_timestamp()-interval '1 hour');
          INSERT INTO public.orders(id,merchant_id,external_source,external_id,import_metadata)
            VALUES('{order}','{merchant}','jumia','collision','{{"platform":"jumia","shopId":"shop","marketplaceKey":"market","jumiaOrderId":"collision"}}');
          INSERT INTO jumia_order_private.lease(id,merchant_id,integration_id,authorization_id,environment,shop_id,marketplace_key,
            country_code,revision,integration_xmin,grant_xmin,prior_cursor,prior_config,upper_cursor,opened_at,expires_at,page_complete)
            SELECT '{lease}',i.merchant_id,i.id,a.id,'staging','shop','market','NG',1,i.xmin,a.xmin,i.last_sync_at,i.sync_config,
              date_trunc('second',clock_timestamp()),clock_timestamp(),clock_timestamp()+interval '2 minutes',true
              FROM public.marketplace_integrations i JOIN public.jumia_authorizations a ON a.id=i.jumia_authorization_id
              WHERE i.id='{integration}';
          INSERT INTO jumia_order_private.member(lease_id,order_id,baci_order_id) VALUES('{lease}','collision','{order}');""")
        return merchant, lease, order

    def write(tenant):
        merchant, lease, order = tenant
        return f"""
          SET SESSION AUTHORIZATION authenticator;
          SET ROLE jumia_order_scheduler;
          SET request.method='POST';
          DO $$ DECLARE n bigint:=floor(extract(epoch FROM clock_timestamp()));
          BEGIN PERFORM set_config('request.jwt.claims',jsonb_build_object('role','jumia_order_scheduler',
            'aud','jumia-order-storage','operation','cache','environment','staging','lease','{lease}',
            'order_id','collision','iat',n,'exp',n+15)::text,false); END $$;
          SELECT public.write_jumia_order_scheduler_cache('{lease}',jsonb_build_object(
            'merchant_id','{merchant}','jumia_order_id','collision','jumia_order_number','1','jumia_shop_id','shop',
            'marketplace_key','market','status','new','customer_name','Fixture','customer_phone','','items','[{{"id":"fixture"}}]'::jsonb,
            'shipping_address','{{}}'::jsonb,'total_amount',1,'currency','NGN','created_at_jumia','2026-10-01T00:00:00Z',
            'baci_order_id','{order}','notification_sent',false));"""

    first, second = seed(), seed()
    with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          text=True, env=env) as held:
        try:
            # Use the actual SELECT result as a barrier, not a guessed sleep.
            held.stdin.write("BEGIN;" + write(first) + "\n")
            held.stdin.flush()
            if held.stdout.readline().strip() != 't':
                raise RuntimeError('first transaction did not own the cache insert')
            if sql(write(second)) != 'f':
                raise RuntimeError('competing merchant was not denied')
            held.stdin.write("COMMIT;\n\\q\n")
            held.stdin.flush()
            held.wait(timeout=5)
        finally:
            if held.poll() is None:
                held.kill()
    if sql(f"""SELECT (SELECT merchant_id='{first[0]}'::uuid FROM public.jumia_orders WHERE jumia_order_id='collision')
        AND (SELECT state='failed' FROM jumia_order_private.lease WHERE id='{second[1]}')
        AND (SELECT count(*)=1 FROM jumia_order_private.cache_binding WHERE order_id='collision')""") != 't':
        raise RuntimeError('race changed the winner or left the losing lease available')
    print('Separate transactions: uncommitted global ID denied to second merchant; winner unchanged and loser fenced')


def main():
    # No DSN, inherited PG settings, TCP listener, or use of the developer's DB.
    env = {k: v for k, v in os.environ.items() if not k.startswith('PG')}
    with tempfile.TemporaryDirectory(prefix='jumia-orders-', dir='/tmp') as socket:
        data = socket + '/db'
        subprocess.run(['initdb', '-D', data, '-A', 'trust', '-U', 'postgres',
                        '--no-locale', '-E', 'UTF8'], check=True, env=env,
                       stdout=subprocess.DEVNULL)
        ctl = ['pg_ctl', '-D', data, '-w']
        subprocess.run(ctl + ['start', '-l', socket + '/postgres.log', '-o',
                              f"-k {socket} -c listen_addresses=''"], check=True, env=env)
        try:
            psql = ['psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', socket,
                    '-U', 'postgres', '-d', 'postgres']
            for source in [HERE / 'jumia_order_scheduler_storage_fixture.inc.sql',
                           MIGRATION, HERE / 'jumia_order_scheduler_storage.sql']:
                subprocess.run(psql + ['-f', source], check=True, env=env, timeout=15)
            conflicting_sessions(psql, env)
        finally:
            subprocess.run(ctl + ['stop', '-m', 'fast'], check=True, env=env)


if __name__ == '__main__':
    main()
