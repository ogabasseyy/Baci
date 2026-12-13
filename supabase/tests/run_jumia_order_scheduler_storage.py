"""Run the synthetic scheduler storage contract on a fresh private Unix socket."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
from uuid import uuid4


HERE = Path(__file__).resolve().parent
MIGRATION = HERE.parent / 'migrations/20261203114545_jumia_order_scheduler_storage.sql'
NOTIFICATION_MIGRATION = HERE.parent / 'migrations/20261203120000_jumia_order_scheduler_notification_receipt.sql'
WRITER_MIGRATION = HERE.parent / 'migrations/20261203121459_jumia_order_scheduler_notification_writer.sql'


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

    def notification(tenant, attempt=None, *, operation=None, canonical=None, ttl=15):
        _, lease, order, external_id = tenant
        operation = operation or ('notification_claim' if attempt is None else 'notification_confirm')
        attempt_arg = 'NULL' if attempt is None else f"'{attempt}'"
        response = sql(f"""
          SET SESSION AUTHORIZATION authenticator; SET ROLE jumia_order_scheduler; SET request.method='POST';
          DO $$ DECLARE n bigint:=floor(extract(epoch FROM clock_timestamp()));
          BEGIN PERFORM set_config('request.jwt.claims',jsonb_build_object('role','jumia_order_scheduler',
            'aud','jumia-order-storage','operation','{operation}','environment','staging','lease','{lease}',
            'order_id','{external_id}','canonical_id','{order}','iat',n,'exp',n+{ttl})::text,false); END $$;
          SELECT public.write_jumia_order_scheduler_notification('{lease}','{external_id}','{canonical or order}',{attempt_arg});""")
        return json.loads(response) if response else None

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
    for kind in ['ordinary', 'confirmed-renewed', 'pending-renewed', 'claim-ack-lost', 'expired-claim', 'legacy-sent',
                 'canonical-drift', 'cache-drift', 'deleted']:
        drift = kind in ('canonical-drift', 'cache-drift', 'deleted')
        tenant = seed(kind)
        merchant, lease, order, external_id = tenant
        first_write = sql(write(tenant))
        if first_write != 't':
            raise RuntimeError(f'could not establish initial {kind} receipt')
        receipt = f"""SELECT concat_ws(':',cache_id,cache_xmin,canonical_xmin) FROM jumia_order_private.member
                      WHERE lease_id='{lease}'"""
        initial = sql(receipt)
        checkpoint = sql(f"SELECT upper_cursor FROM jumia_order_private.lease WHERE id='{lease}'")
        if notification(tenant, operation='cache') is not None or notification(tenant, canonical=str(uuid4())) is not None:
            raise RuntimeError('an unrelated operation or canonical identity obtained a delivery claim')
        claim = None
        if kind != 'legacy-sent':
            claim = notification(tenant, ttl=2 if kind == 'expired-claim' else 15)
            if not claim or claim.get('status') != 'claimed' or notification(tenant) is not None:
                raise RuntimeError('delivery claim was not exclusive or attempted twice')
        else:
            sql(f"UPDATE public.jumia_orders SET notification_sent=true WHERE jumia_order_id='{external_id}'")
        sent = 0
        if kind not in ('claim-ack-lost', 'legacy-sent'):
            sent += 1  # fixed synthetic send; no network or external side effect
            if notification(tenant, str(uuid4())) is not None:
                raise RuntimeError('delivery was confirmed using the wrong attempt')
            if kind == 'expired-claim':
                sql(f"SELECT pg_sleep_until(to_timestamp({claim['expiresAt']}/1000.0)+interval '2 milliseconds')")
                if notification(tenant, claim['attemptId']) is not None or notification(tenant) is not None:
                    raise RuntimeError('a fresh confirm JWT revived an expired send permit')
            elif kind != 'pending-renewed' and not drift:
                if notification(tenant, claim['attemptId']) != {'status': 'delivered'}:
                    raise RuntimeError('the holder could not settle a confirmed delivery')
                # The scheduler need not receive the settlement acknowledgment.
                # A new invocation must discover delivery, not send again.
        if kind in ('confirmed-renewed', 'pending-renewed', 'claim-ack-lost', 'legacy-sent'):
            renewed = str(uuid4())
            sql(f"""BEGIN;
              UPDATE jumia_order_private.lease SET state='failed' WHERE id='{lease}';
              INSERT INTO jumia_order_private.lease(id,merchant_id,integration_id,authorization_id,environment,shop_id,
                marketplace_key,country_code,revision,integration_xmin,grant_xmin,prior_cursor,prior_config,upper_cursor,
                opened_at,expires_at,page_complete)
              SELECT '{renewed}',merchant_id,integration_id,authorization_id,environment,shop_id,marketplace_key,
                country_code,revision,integration_xmin,grant_xmin,prior_cursor,prior_config,upper_cursor,
                opened_at,expires_at,page_complete FROM jumia_order_private.lease WHERE id='{lease}';
              INSERT INTO jumia_order_private.member(lease_id,order_id,baci_order_id)
                VALUES ('{renewed}','{external_id}','{order}');
              COMMIT;""")
            tenant = merchant, renewed, order, external_id
            lease = renewed
        if kind == 'canonical-drift':
            # A different committed row version with unchanged attribution.
            sql(f"UPDATE public.orders SET total=42 WHERE id='{order}'")
        elif kind == 'cache-drift':
            sql(f"UPDATE public.jumia_orders SET status='delivered' WHERE jumia_order_id='{external_id}'")
        elif kind == 'deleted':
            sql(f"UPDATE public.jumia_orders SET notification_sent=true WHERE jumia_order_id='{external_id}'")
            sql(f"DELETE FROM public.jumia_orders WHERE jumia_order_id='{external_id}'")
        if drift and notification(tenant, claim['attemptId']) is not None:
            raise RuntimeError(f'{kind}: writer confirmed delivery after its physical proof changed')
        replay = sql(write(tenant))
        if kind == 'legacy-sent' and (notification(tenant) is not None or sql(f"""
            SELECT count(*) FROM jumia_order_private.notification_receipt WHERE order_id='{external_id}'
        """) != '0'):
            raise RuntimeError('writer resent or promoted an unverified legacy notification')
        if kind in ('confirmed-renewed', 'pending-renewed', 'claim-ack-lost'):
            observed = notification(tenant)
            if observed and observed.get('status') == 'claimed':
                sent += 1
            if observed != ({'status': 'delivered'} if kind == 'confirmed-renewed' else None):
                raise RuntimeError(f'{kind}: renewed lease returned the wrong delivery state')
            if sent != (0 if kind == 'claim-ack-lost' else 1):
                raise RuntimeError(f'{kind}: ambiguous acknowledgment caused a resend')
            if kind != 'confirmed-renewed' and notification(tenant, claim['attemptId']) is not None:
                raise RuntimeError('a new lease settled an old attempt')
        final = sql(f"""
          SET SESSION AUTHORIZATION authenticator; SET ROLE jumia_order_scheduler; SET request.method='POST';
          DO $$ DECLARE n bigint:=floor(extract(epoch FROM clock_timestamp()));
          BEGIN PERFORM set_config('request.jwt.claims',jsonb_build_object('role','jumia_order_scheduler',
            'aud','jumia-order-storage','operation','finish','environment','staging','lease','{lease}',
            'iat',n,'exp',n+15)::text,false); END $$;
          SELECT public.finish_jumia_order_scheduler_cursor('{lease}','{checkpoint}');""")
        decision = 't' if kind in ('ordinary', 'confirmed-renewed') else 'f'
        cursor = sql(f"""SELECT i.last_sync_at=l.upper_cursor FROM public.marketplace_integrations i
                         JOIN jumia_order_private.lease l ON l.integration_id=i.id WHERE l.id='{lease}'""")
        material = sql(f"SELECT status FROM public.jumia_orders WHERE jumia_order_id='{external_id}'")
        expected_cache = 't' if kind in ('pending-renewed', 'claim-ack-lost', 'expired-claim', 'legacy-sent') else decision
        if ((replay, final, cursor) != (expected_cache, decision, decision) or initial != sql(receipt) or
                material != {'cache-drift': 'delivered', 'deleted': ''}.get(kind, 'new')):
            failures.append(f'{kind}: replay={replay}, finish={final}, cursor={cursor}, preserved-receipt={initial == sql(receipt)}, status={material!r}')
    if failures:
        raise RuntimeError('; '.join(failures))
    print('Committed identical replay preserved receipt; canonical/cache drift and deletion held without mutation or cursor advance')
    print('Lost claim, send, and settlement acknowledgments across lease renewal: no resend; only confirmed delivery advanced')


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
                           MIGRATION, NOTIFICATION_MIGRATION, WRITER_MIGRATION, HERE / 'jumia_order_scheduler_storage.sql']:
                subprocess.run(psql + ['-f', source], check=True, env=env, timeout=15)
            conflicting_sessions(psql, env)
        finally:
            subprocess.run(ctl + ['stop', '-m', 'fast'], check=True, env=env)


if __name__ == '__main__':
    main()
