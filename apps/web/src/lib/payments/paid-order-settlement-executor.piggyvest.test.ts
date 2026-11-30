import { describe, expect, it, vi } from 'vitest';
import type { StepContext } from '@/lib/payments/apply-paid-order-side-effects';
import { buildSettlementExecutor } from '@/lib/payments/paid-order-settlement-executor';
import type {
  PaidOrderSideEffectTransaction,
  ServiceRoleClient,
} from '@/lib/payments/paid-order-side-effect-types';

const transaction: PaidOrderSideEffectTransaction = {
  amount: 50_000,
  gateway_reference: 'pvb-ref-1',
  id: 'txn-1',
  merchant_id: 'merchant-1',
  order_id: 'order-1',
  platform_fee: 0,
};

const stepContext = {
  consistency: { consistent: true },
  gatewayResponse: { status: 'success' },
  transaction,
} as unknown as StepContext;

function setup(error: { message: string } | null = null) {
  const rpc = vi.fn(async () => ({ data: null, error }));
  return { rpc, supabase: { rpc } as unknown as ServiceRoleClient };
}

describe('buildSettlementExecutor for PiggyVest', () => {
  it('books a zero-fee direct-to-merchant settlement through the v2 RPC', async () => {
    const { rpc, supabase } = setup();
    const result = await buildSettlementExecutor({
      externalGatewayReference: 'pvb-ref-1',
      settlementGateway: 'piggyvest',
      supabase,
      transaction,
    })(stepContext);

    expect(result).toEqual({
      gateway_fee: 0,
      gross_amount: 50_000,
      platform_fee: 0,
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('record_merchant_settlement_v2', {
      p_description: 'Order payment via piggyvest (direct to merchant)',
      p_gateway: 'piggyvest',
      p_gateway_fee: 0,
      p_gateway_reference: 'pvb-ref-1',
      p_gross_amount: 50_000,
      p_merchant_id: 'merchant-1',
      p_metadata: { piggyvest_reference: 'pvb-ref-1' },
      p_platform_fee: 0,
      p_settlement_type: 'direct_to_merchant',
      p_source_id: 'order-1',
      p_source_type: 'order',
    });
  });

  it('ignores a supplied gateway fee and platform fee', async () => {
    const { rpc, supabase } = setup();
    await buildSettlementExecutor({
      allocatedGatewayFeeNgn: 250,
      externalGatewayReference: 'pvb-ref-1',
      settlementGateway: 'piggyvest',
      supabase,
      transaction: { ...transaction, platform_fee: 900 },
    })(stepContext);
    expect(rpc).toHaveBeenCalledWith(
      'record_merchant_settlement_v2',
      expect.objectContaining({ p_gateway_fee: 0, p_platform_fee: 0 })
    );
  });

  it('surfaces a settlement RPC failure so the step retries', async () => {
    const { supabase } = setup({ message: 'boom' });
    await expect(
      buildSettlementExecutor({
        externalGatewayReference: 'pvb-ref-1',
        settlementGateway: 'piggyvest',
        supabase,
        transaction,
      })(stepContext)
    ).rejects.toThrow();
  });
});
