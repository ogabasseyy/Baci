import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(
    process.cwd(),
    '../../supabase/migrations/20261127063000_scope_paid_order_evidence_account_rotation.sql'
  ),
  'utf8'
);

describe('paid-order refund evidence index migration', () => {
  it('keeps an already-created scoped index when replaying repaired database states', () => {
    expect(migration).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS\s+paid_order_verified_refund_evidence_merchant_method_reference_uidx/
    );
  });

  it('replays the merchant-scope column and constraints safely', () => {
    expect(migration).toMatch(/ADD COLUMN IF NOT EXISTS merchant_id uuid/);
    expect(migration).toMatch(
      /DROP CONSTRAINT IF EXISTS paid_order_verified_refund_evidence_method_reference_key/
    );
    expect(migration).toMatch(
      /ADD CONSTRAINT paid_order_verified_refund_evidence_merchant_id_fkey\s+FOREIGN KEY \(merchant_id\) REFERENCES public\.merchants\(id\)/
    );
    expect(migration).toMatch(
      /paid_order_verified_refund_evidence_merchant_id_fkey has an unexpected definition/
    );
    expect(migration).toMatch(
      /DROP TRIGGER IF EXISTS paid_order_verified_refund_evidence_merchant_guard/
    );
    expect(migration).toMatch(
      /CREATE OR REPLACE FUNCTION private\.bind_paid_order_verified_refund_evidence_merchant\(\)/
    );
  });
});
