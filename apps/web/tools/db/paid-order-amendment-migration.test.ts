import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const verifiedFundingMigration = readFileSync(
  resolve(
    process.cwd(),
    '../../supabase/migrations/20261122130417_admit_verified_funding_paid_order_amendments.sql'
  ),
  'utf8'
);
const verifiedSettlementMigration = readFileSync(
  resolve(
    process.cwd(),
    '../../supabase/migrations/20261122142003_qualify_verified_tender_amendment_settlement.sql'
  ),
  'utf8'
);
const staffTenderMigration = readFileSync(
  resolve(
    process.cwd(),
    '../../supabase/migrations/20261130130000_hide_blocked_paid_order_staff_tender.sql'
  ),
  'utf8'
);
const tenderReplayIndexMigration = readFileSync(
  resolve(
    process.cwd(),
    '../../supabase/migrations/20261202211800_index_paid_order_tender_replay_lookup.sql'
  ),
  'utf8'
);

describe('paid-order amendment migration recovery guards', () => {
  it('continues when the verified-funding table was created by a partial repair', () => {
    expect(verifiedFundingMigration).toMatch(
      /CREATE TABLE IF NOT EXISTS private\.paid_order_verified_funding\s*\(/
    );
  });

  it('replaces the capture-digest function when it exists after a partial repair', () => {
    expect(verifiedFundingMigration).toMatch(
      /CREATE OR REPLACE FUNCTION private\.paid_order_verified_capture_digest\s*\(/
    );
  });

  it('adds missing tender configuration columns and rejects incompatible existing definitions', () => {
    expect(verifiedSettlementMigration).toMatch(
      /ADD COLUMN IF NOT EXISTS verified_cash_pos_enabled boolean NOT NULL DEFAULT false/
    );
    expect(verifiedSettlementMigration).toMatch(
      /ADD COLUMN IF NOT EXISTS verified_credit_direct_refunds_enabled boolean NOT NULL DEFAULT false/
    );
    expect(verifiedSettlementMigration).toMatch(
      /pg_get_expr\(default_value\.adbin, default_value\.adrelid\) IS DISTINCT FROM 'false'/
    );
  });

  it('does not offer a second staff tender while incoming bound evidence is unresolved', () => {
    expect(staffTenderMigration).toMatch(
      /e\.bound_order_id = p_order_id AND e\.direction = 'incoming'\s+AND e\.allocation IS NULL/
    );
  });

  it('indexes merchant-scoped tender replay lookups', () => {
    expect(tenderReplayIndexMigration).toMatch(
      /CREATE INDEX IF NOT EXISTS paid_order_bank_evidence_merchant_transaction_idx\s+ON private\.paid_order_bank_evidence\s*\(merchant_id, bank_transaction_id\)/i
    );
  });
});
