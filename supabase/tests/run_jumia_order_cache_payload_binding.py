"""Run the synthetic cache-binding contract in a disposable socket-only database."""

import os
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
from run_jumia_order_cross_window_overlap import HERE, MIGRATIONS, VAT_SCHEMA, VAT_TRIGGERS


def main():
    env = {key: value for key, value in os.environ.items() if not key.startswith('PG')}
    with tempfile.TemporaryDirectory(prefix='jumia-cache-', dir='/tmp') as sock:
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
            args = [
                '-f', HERE / 'jumia_order_scheduler_storage_fixture.inc.sql',
                '-f', HERE / 'jumia_order_durable_window_fixture.inc.sql',
                '-c', VAT_SCHEMA,
                '-f', MIGRATIONS / '20260626130058_replace_imported_order_items_rpc.sql',
                '-f', MIGRATIONS / '20260930160089_suppress_unchanged_tax_subtotal_rebuilds.sql',
                '-c', VAT_TRIGGERS,
                '-f', MIGRATIONS / '20260627134638_preserve_imported_order_item_snapshots.sql',
                '-f', MIGRATIONS / '20261203114545_jumia_order_scheduler_storage.sql',
                '-f', MIGRATIONS / '20261203120000_jumia_order_scheduler_notification_receipt.sql',
                '-f', MIGRATIONS / '20261203121459_jumia_order_scheduler_notification_writer.sql',
                '-f', MIGRATIONS / '20261203180000_jumia_order_durable_window.sql',
                '-f', MIGRATIONS / '20261203180500_jumia_order_durable_window_execution.sql',
                '-f', MIGRATIONS / '20261203186000_jumia_order_cross_window_overlap.sql',
            ]
            migration = MIGRATIONS / '20261203188000_jumia_order_cache_payload_binding.sql'
            if migration.exists():
                args.extend(['-f', migration])
            sample = MIGRATIONS / '20261203190000_jumia_completed_order_sample.sql'
            if sample.exists():
                args.extend(['-f', sample])
            args.extend(['-f', HERE / 'jumia_order_cache_payload_binding.sql'])
            if migration.exists():
                args.extend(['-f', HERE / 'jumia_order_durable_window.sql',
                             '-f', HERE / 'jumia_order_cross_window_overlap.sql'])
            subprocess.run(psql + args, check=True, env=env, timeout=30)
        finally:
            subprocess.run(ctl + ['stop', '-m', 'fast'], check=True, env=env)


if __name__ == '__main__':
    main()
