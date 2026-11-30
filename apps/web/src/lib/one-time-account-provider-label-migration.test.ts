import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (name: string) =>
  readFileSync(
    resolve(process.cwd(), `../../supabase/migrations/${name}`),
    'utf8'
  );
const labelMigration = read(
  '20261128170100_one_time_account_customer_provider_label.sql'
);
const precedenceMigration = read(
  '20261128170000_piggyvest_invoice_account_precedence.sql'
);

describe('customer-facing provider label migration', () => {
  it('maps the provider in both customer payment-account projections', () => {
    expect(labelMigration).toContain(
      "'provider', CASE opa.provider WHEN 'piggyvest' THEN 'one_time' ELSE opa.provider END"
    );
    expect(labelMigration).toContain(
      "CASE account.provider WHEN 'piggyvest' THEN 'one_time' ELSE account.provider END"
    );
  });

  it('never selects the raw provider column into a customer response', () => {
    expect(labelMigration).not.toMatch(/'provider',\s*opa\.provider\s*,/);
    expect(labelMigration).not.toMatch(/^\s*account\.provider,\s*$/m);
  });

  it('keeps the tracking and receipt grants unchanged', () => {
    expect(labelMigration).toContain(
      'GRANT EXECUTE ON FUNCTION public.get_order_tracking(TEXT, UUID, TEXT, TEXT, TEXT)\n  TO anon, authenticated, service_role;'
    );
    expect(labelMigration).toContain(
      'GRANT EXECUTE ON FUNCTION public.get_customer_order_payment_accounts(uuid[])\n  TO authenticated;'
    );
  });
});

describe('invoice account precedence migration', () => {
  it('ranks one-time first, Paystack second and rejects NULL-expiry one-time rows', () => {
    expect(precedenceMigration).toContain(
      "WHEN 'piggyvest' THEN 0 WHEN 'paystack' THEN 1 ELSE 2 END"
    );
    expect(precedenceMigration).toContain(
      "opa.provider IS DISTINCT FROM 'piggyvest'"
    );
    expect(precedenceMigration).toContain("interval '15 minutes'");
  });

  it('expires the order account row when the inflow is claimed', () => {
    expect(precedenceMigration).toMatch(
      /UPDATE public\.order_payment_accounts\s+SET expires_at = now\(\)[\s\S]*provider = 'piggyvest'/
    );
  });
});
