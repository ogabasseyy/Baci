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
});
