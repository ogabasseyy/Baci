"""Synthetic durable-window contracts on a disposable, local Unix socket only."""

import os
from pathlib import Path
import subprocess
import tempfile
from uuid import uuid4


HERE = Path(__file__).resolve().parent
MIGRATIONS = HERE.parent / 'migrations'
BRIDGE = MIGRATIONS / '20261203180000_jumia_order_durable_window.sql'
BRIDGE_EXECUTION = MIGRATIONS / '20261203180500_jumia_order_durable_window_execution.sql'


def separate_sessions(psql, env):
    def sql(statement):
        return subprocess.check_output(psql, input=statement, env=env, text=True, timeout=8).strip()

    merchant, integration, grant = [str(uuid4()) for _ in range(3)]
    external = 'concurrent-' + integration
    fingerprint = 'v1:sha256:' + 'c' * 64
    lease = sql(f"""
        INSERT INTO public.merchants(id,plan_tier) VALUES('{merchant}','pro');
        INSERT INTO public.jumia_authorizations(id,merchant_id,token_expires_at,rotation_version)
          VALUES('{grant}','{merchant}',clock_timestamp()+interval '1 hour',1);
        INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
          is_active,connection_method,jumia_authorization_id,last_sync_at) VALUES('{integration}','{merchant}','jumia','shop','market','NG',
          true,'self_authorization','{grant}',date_trunc('second',clock_timestamp())-interval '1 hour');
        SELECT jumia_order_private.open_work_window('{integration}','staging',date_trunc('second',clock_timestamp()),
          clock_timestamp()+interval '4 minutes');""")
    def attest(lease_id, members, result):
        return f"""SELECT jumia_order_private.attest_work_window(jsonb_build_object(
        'leaseId',l.id,'credentialVersion','1','priorCursor',l.prior_cursor,
        'updatedAfter',to_char(w.lower_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'updatedBefore',to_char(l.upper_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'scope',jsonb_build_object('merchantId',l.merchant_id,'integrationId',l.integration_id,'authorizationId',l.authorization_id,
          'environment','staging','shopId','shop','marketplaceKey','market','countryCode','NG'),
        'members',{members})) {result}
        FROM jumia_order_private.lease l JOIN jumia_order_private.work_window w ON w.id=l.work_window_id WHERE l.id='{lease_id}';"""

    member = (
        f"jsonb_build_object('orderId','{external}', 'updatedAt',to_char(l.prior_cursor,'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),"
        f"'listingFingerprint','{fingerprint}','totalItems',1)"
    )
    large = f"(SELECT jsonb_agg({member}||jsonb_build_object('orderId','{external}-'||n)) FROM generate_series(1,1001) n)"
    if sql(attest(lease, large, "->>'reason'")) != 'manifest_limit':
        raise RuntimeError('the overflow did not durably authorize the exact lease to contract')

    shrink = f"""SELECT jumia_order_private.contract_work_window(l.id,l.upper_cursor-interval '1 second',
      clock_timestamp()+interval '4 minutes') FROM jumia_order_private.lease l WHERE l.id='{lease}';"""
    with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env) as held:
        try:
            held.stdin.write('BEGIN;\n' + shrink + '\n')
            held.stdin.flush()
            contracted = held.stdout.readline().strip()
            if not contracted or sql(shrink):
                raise RuntimeError('concurrent callers superseded the same lease more than once or not at all')
            held.stdin.write('COMMIT;\n\\q\n')
            held.stdin.flush()
            held.wait(timeout=5)
        finally:
            if held.poll() is None:
                held.kill()
    if sql(shrink) or sql(f"SELECT jumia_order_private.renew_work_window('{lease}','{lease}',clock_timestamp()+interval '4 minutes');"):
        raise RuntimeError('superseded lease was not permanently retired')
    lease = contracted
    request = attest(lease, f'jsonb_build_array({member})', 'IS NOT NULL')
    if sql(request) != 't':
        raise RuntimeError('committed fresh window was not attested')
    write = f"""SELECT jumia_order_private.import_work_member('{lease}','{external}','{fingerprint}',jsonb_build_object(
      'order_number','JUMIA-{external}','customer_name','Fixture','customer_email','fixture@example.test','customer_phone','',
      'shipping_status','pending','payment_status','unpaid','total',1,'subtotal',1,'shipping_fee',0,'tax_amount',0,'discount_amount',0,
      'currency','NGN','original_currency','NGN','original_total',1,'notes','Fixture','shipping_address','{{}}'::jsonb,
      'created_at',to_char(l.prior_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),'updated_at',to_char(l.prior_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'jumia_order_number','1','jumia_status','pending','expected_item_count',1),
      '[{{"name":"Fixture","price":1,"quantity":1,"line_id":1,"fulfillment_data":{{"source_platform":"jumia","jumia_order_item_id":"line"}}}}]'::jsonb)
      FROM jumia_order_private.lease l WHERE l.id='{lease}';"""
    # Discard the actual committed importer reply: a new invocation can only
    # learn the canonical identifier from persisted rows, then check the exact receipt.
    sql(write)
    order = sql(f"SELECT id FROM public.orders WHERE external_id='{external}';")
    versions = f"SELECT concat(o.xmin,':',c.id,':',c.xmin) FROM public.orders o JOIN public.order_items c ON c.order_id=o.id WHERE o.id='{order}';"
    if not order or not (before := sql(versions)) or order not in sql(write) or before != sql(versions):
        raise RuntimeError('lost ACK recovery rewrote or failed to find the exact committed import')

    with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env) as held:
        try:
            held.stdin.write('BEGIN;\n' + request + '\n')
            held.stdin.flush()
            if held.stdout.readline().strip() != 't':
                raise RuntimeError('holding connection did not lock the verified window')
            for change in [f"INSERT INTO public.order_items(order_id,name,price,quantity) VALUES('{order}','extra',1,1)",
                           f"UPDATE public.order_items SET name='mutated' WHERE order_id='{order}'"]:
                blocked = subprocess.run(psql, text=True, env=env, timeout=5, capture_output=True,
                                         input=f"SET lock_timeout='100ms'; {change};")
                if blocked.returncode == 0 or 'lock timeout' not in blocked.stderr:
                    raise RuntimeError('verification failed to fence a concurrent child writer')
            held.stdin.write('COMMIT;\n\\q\n')
            held.stdin.flush()
            held.wait(timeout=5)
        finally:
            if held.poll() is None:
                held.kill()
    sql(f"UPDATE public.order_items SET name='mutated' WHERE order_id='{order}';")
    sql(f"UPDATE public.order_items SET name='Fixture' WHERE order_id='{order}';")
    if sql(request) != 'f' or sql(write) or before == sql(versions):
        raise RuntimeError('edit-away/edit-back resumed with different committed child xmin')
    print('Separate sessions: competing contractions retired one predecessor; lost ACK, child locks and revision drift passed')


def main():
    env = {key: value for key, value in os.environ.items() if not key.startswith('PG')}
    env['PGOPTIONS'] = '-c timezone=UTC'
    with tempfile.TemporaryDirectory(prefix='jumia-window-', dir='/tmp') as sock:
        data = sock + '/db'
        subprocess.run(['initdb', '-D', data, '-A', 'trust', '-U', 'postgres',
                        '--no-locale', '-E', 'UTF8'], check=True, env=env,
                       stdout=subprocess.DEVNULL)
        ctl = ['pg_ctl', '-D', data, '-w']
        subprocess.run(ctl + ['start', '-l', sock + '/postgres.log', '-o',
                              f"-k {sock} -c listen_addresses=''"], check=True, env=env)
        try:
            psql = ['psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', sock,
                    '-U', 'postgres', '-d', 'postgres']
            sources = [HERE / 'jumia_order_scheduler_storage_fixture.inc.sql',
                       HERE / 'jumia_order_durable_window_fixture.inc.sql',
                       MIGRATIONS / '20260626130058_replace_imported_order_items_rpc.sql',
                       MIGRATIONS / '20260627134638_preserve_imported_order_item_snapshots.sql',
                       MIGRATIONS / '20261203114545_jumia_order_scheduler_storage.sql',
                       MIGRATIONS / '20261203120000_jumia_order_scheduler_notification_receipt.sql',
                       MIGRATIONS / '20261203121459_jumia_order_scheduler_notification_writer.sql']
            # The SQL contract itself reports the missing source boundary during RED.
            if BRIDGE.exists():
                sources.extend([BRIDGE, BRIDGE_EXECUTION, HERE / 'jumia_order_scheduler_storage.sql'])
            for source in [*sources, HERE / 'jumia_order_durable_window.sql']:
                subprocess.run(psql + ['-f', source], check=True, env=env, timeout=25)
            separate_sessions(psql, env)
        finally:
            subprocess.run(ctl + ['stop', '-m', 'fast'], check=True, env=env)


if __name__ == '__main__':
    main()
