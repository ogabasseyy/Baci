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

    def seed(external_id='collision'):
        merchant, grant, integration, lease, order = [str(uuid4()) for _ in range(5)]
        sql(f"""
          INSERT INTO public.merchants(id,plan_tier) VALUES('{merchant}','pro');
          INSERT INTO public.jumia_authorizations(id,merchant_id,token_expires_at,rotation_version)
            VALUES('{grant}','{merchant}',clock_timestamp()+interval '1 hour',1);
          INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
            is_active,connection_method,jumia_authorization_id,last_sync_at) VALUES('{integration}','{merchant}','jumia','shop','market','NG',
            true,'self_authorization','{grant}',clock_timestamp()-interval '1 hour');
          INSERT INTO public.orders(id,merchant_id,external_source,external_id,import_metadata)
            VALUES('{order}','{merchant}','jumia','{external_id}','{{"platform":"jumia","shopId":"shop","marketplaceKey":"market","jumiaOrderId":"{external_id}"}}');
          INSERT INTO jumia_order_private.lease(id,merchant_id,integration_id,authorization_id,environment,shop_id,marketplace_key,
            country_code,revision,integration_xmin,grant_xmin,prior_cursor,prior_config,upper_cursor,opened_at,expires_at,page_complete)
            SELECT '{lease}',i.merchant_id,i.id,a.id,'staging','shop','market','NG',1,i.xmin,a.xmin,i.last_sync_at,i.sync_config,
              date_trunc('second',clock_timestamp()),clock_timestamp(),clock_timestamp()+interval '2 minutes',true
              FROM public.marketplace_integrations i JOIN public.jumia_authorizations a ON a.id=i.jumia_authorization_id
              WHERE i.id='{integration}';
          INSERT INTO jumia_order_private.member(lease_id,order_id,baci_order_id) VALUES('{lease}','{external_id}','{order}');""")
        return merchant, lease, order, external_id

    def write(tenant):
        merchant, lease, order, external_id = tenant
        return f"""
          SET SESSION AUTHORIZATION authenticator;
          SET ROLE jumia_order_scheduler;
          SET request.method='POST';
          DO $$ DECLARE n bigint:=floor(extract(epoch FROM clock_timestamp()));
          BEGIN PERFORM set_config('request.jwt.claims',jsonb_build_object('role','jumia_order_scheduler',
            'aud','jumia-order-storage','operation','cache','environment','staging','lease','{lease}',
            'order_id','{external_id}','iat',n,'exp',n+15)::text,false); END $$;
          SELECT public.write_jumia_order_scheduler_cache('{lease}',jsonb_build_object(
            'merchant_id','{merchant}','jumia_order_id','{external_id}','jumia_order_number','1','jumia_shop_id','shop',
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

    failures = []
    for kind in ['ordinary', 'canonical-drift', 'cache-drift', 'deleted']:
        tenant = seed(kind)
        _, lease, order, external_id = tenant
        first_write = sql(write(tenant))
        if first_write != 't':
            raise RuntimeError(f'could not establish initial {kind} receipt')
        receipt = f"""SELECT concat_ws(':',cache_id,cache_xmin,canonical_xmin) FROM jumia_order_private.member
                      WHERE lease_id='{lease}'"""
        initial = sql(receipt)
        checkpoint = sql(f"SELECT upper_cursor FROM jumia_order_private.lease WHERE id='{lease}'")
        if kind == 'canonical-drift':
            # A different committed row version with unchanged attribution.
            sql(f"UPDATE public.orders SET total=42 WHERE id='{order}'")
        elif kind == 'cache-drift':
            sql(f"UPDATE public.jumia_orders SET status='delivered' WHERE jumia_order_id='{external_id}'")
        elif kind == 'deleted':
            sql(f"UPDATE public.jumia_orders SET notification_sent=true WHERE jumia_order_id='{external_id}'")
            sql(f"DELETE FROM public.jumia_orders WHERE jumia_order_id='{external_id}'")
        replay = sql(write(tenant))
        final = sql(f"""
          SET SESSION AUTHORIZATION authenticator; SET ROLE jumia_order_scheduler; SET request.method='POST';
          DO $$ DECLARE n bigint:=floor(extract(epoch FROM clock_timestamp()));
          BEGIN PERFORM set_config('request.jwt.claims',jsonb_build_object('role','jumia_order_scheduler',
            'aud','jumia-order-storage','operation','finish','environment','staging','lease','{lease}',
            'iat',n,'exp',n+15)::text,false); END $$;
          SELECT public.finish_jumia_order_scheduler_cursor('{lease}','{checkpoint}');""")
        decision = 't' if kind == 'ordinary' else 'f'
        cursor = sql(f"""SELECT i.last_sync_at=l.upper_cursor FROM public.marketplace_integrations i
                         JOIN jumia_order_private.lease l ON l.integration_id=i.id WHERE l.id='{lease}'""")
        material = sql(f"SELECT status FROM public.jumia_orders WHERE jumia_order_id='{external_id}'")
        if ((replay, final, cursor) != (decision,) * 3 or initial != sql(receipt) or
                material != {'cache-drift': 'delivered', 'deleted': ''}.get(kind, 'new')):
            failures.append(f'{kind}: replay={replay}, finish={final}, cursor={cursor}, preserved-receipt={initial == sql(receipt)}, status={material!r}')
    if failures:
        raise RuntimeError('; '.join(failures))
    print('Committed identical replay preserved receipt; canonical/cache drift and deletion held without mutation or cursor advance')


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
