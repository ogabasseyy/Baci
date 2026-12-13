"""Run the cross-window regression in one disposable local PostgreSQL instance."""

import os
from pathlib import Path
import subprocess
import tempfile


HERE = Path(__file__).resolve().parent
MIGRATIONS = HERE.parent / 'migrations'

# Expose the real tax-trigger dependencies missing from the scheduler fixture.
VAT_SCHEMA = '''
ALTER TABLE public.merchants ADD COLUMN vat_registration_status text DEFAULT 'not_registered';
ALTER TABLE public.orders ADD COLUMN tax_basis text, ADD COLUMN gift_wrapping_fee numeric DEFAULT 0,
  ADD COLUMN tax_exclusive_amount numeric, ADD COLUMN tax_inclusive_amount numeric,
  ADD COLUMN invoice_issue_date date, ADD COLUMN tax_point_date date;
ALTER TABLE public.order_items ADD COLUMN vat_category_code text DEFAULT 'S',
  ADD COLUMN vat_rate numeric DEFAULT 7.5, ADD COLUMN vat_amount numeric DEFAULT 0, ADD COLUMN unit_code text DEFAULT 'EA';
CREATE TABLE public.order_tax_subtotals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  vat_category_code text NOT NULL, vat_rate numeric NOT NULL, taxable_amount numeric NOT NULL, tax_amount numeric NOT NULL
);
'''
VAT_TRIGGERS = '''
CREATE TRIGGER trigger_populate_order_item_tax BEFORE INSERT ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION public.populate_order_item_tax();
CREATE TRIGGER trigger_update_order_tax_totals AFTER INSERT OR UPDATE OR DELETE ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION public.update_order_tax_totals();
'''

def main():
    env = {key: value for key, value in os.environ.items() if not key.startswith('PG')}
    env['PGOPTIONS'] = '-c timezone=UTC'
    with tempfile.TemporaryDirectory(prefix='jumia-overlap-', dir='/tmp') as sock:
        data = sock + '/db'
        subprocess.run(['initdb', '-D', data, '-A', 'trust', '-U', 'fixture_admin',
                        '--no-locale', '-E', 'UTF8'], check=True, env=env,
                       stdout=subprocess.DEVNULL)
        ctl = ['pg_ctl', '-D', data, '-w']
        subprocess.run(ctl + ['start', '-l', sock + '/postgres.log', '-o',
                              f"-k {sock} -c listen_addresses=''"], check=True, env=env)
        try:
            connection = ['psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', sock,
                          '-d', 'postgres']
            admin = connection + ['-U', 'fixture_admin']
            psql = connection + ['-U', 'postgres']
            # Fixture bootstrapping creates roles and objects. Replay the target
            # migration only after removing superuser from their owner.
            subprocess.run(admin + [
                '-c', 'CREATE ROLE postgres LOGIN SUPERUSER',
                '-c', 'GRANT CREATE ON SCHEMA public TO postgres',
            ], check=True, env=env, timeout=25)
            subprocess.run(psql + [
                '-f', HERE / 'jumia_order_scheduler_storage_fixture.inc.sql',
                '-f', HERE / 'jumia_order_durable_window_fixture.inc.sql',
                '-c', VAT_SCHEMA,
                '-f', MIGRATIONS / '20260626130058_replace_imported_order_items_rpc.sql',
                '-f', MIGRATIONS / '20260930160089_suppress_unchanged_tax_subtotal_rebuilds.sql',
                '-c', VAT_TRIGGERS,
            ], check=True, env=env, timeout=25)
            sources = [
                MIGRATIONS / '20260627134638_preserve_imported_order_item_snapshots.sql',
                MIGRATIONS / '20261203114545_jumia_order_scheduler_storage.sql',
                MIGRATIONS / '20261203120000_jumia_order_scheduler_notification_receipt.sql',
                MIGRATIONS / '20261203121459_jumia_order_scheduler_notification_writer.sql',
                MIGRATIONS / '20261203180000_jumia_order_durable_window.sql',
                MIGRATIONS / '20261203180500_jumia_order_durable_window_execution.sql',
            ]
            for source in sources:
                subprocess.run(psql + ['-f', source], check=True, env=env, timeout=25)
            subprocess.run(admin + ['-c', 'ALTER ROLE postgres NOSUPERUSER'],
                           check=True, env=env, timeout=25)
            subprocess.run(psql + [
                '-v', 'VERBOSITY=verbose',
                '-f', MIGRATIONS / '20261203186000_jumia_order_cross_window_overlap.sql',
                '-f', HERE / 'jumia_order_cross_window_overlap_suppression.inc.sql',
            ], check=True, env=env, timeout=25)
            subprocess.run(admin + ['-f', HERE / 'jumia_order_cross_window_overlap.sql'],
                           check=True, env=env, timeout=25)
        finally:
            subprocess.run(ctl + ['stop', '-m', 'fast'], check=True, env=env)


if __name__ == '__main__':
    main()
