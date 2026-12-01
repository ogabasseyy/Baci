import { describe, expect, it, vi } from 'vitest';
import {
  claimPetrockLookupPoll,
  finalizePetrockLookup,
  markPetrockSubmissionUnknown,
  recordPetrockSubmission,
  reschedulePetrockLookupPoll,
} from './petrock-lookup-state';

describe('Petrock lookup state transitions', () => {
  it('records the accepted order through the conditional RPC', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });

    await expect(
      recordPetrockSubmission({
        leaseToken: 'lease-1',
        lookupId: 'lookup-1',
        nextPollAt: '2026-07-10T12:00:02.000Z',
        orderId: 'order-1',
        providerStatus: 'new',
        supabaseAdmin: { rpc } as never,
      })
    ).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledWith('record_petrock_imei_submission', {
      p_lookup_id: 'lookup-1',
      p_lease_token: 'lease-1',
      p_next_poll_at: '2026-07-10T12:00:02.000Z',
      p_order_id: 'order-1',
      p_provider_status: 'new',
    });
  });

  it('marks ambiguous submission without refunding', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });

    await markPetrockSubmissionUnknown({
      leaseToken: 'lease-1',
      lookupId: 'lookup-1',
      providerOrderId: 'order-1',
      providerStatus: 'submit_timeout',
      supabaseAdmin: { rpc } as never,
    });

    expect(rpc).toHaveBeenCalledWith(
      'mark_petrock_imei_submission_unknown',
      expect.objectContaining({
        p_lease_token: 'lease-1',
        p_lookup_id: 'lookup-1',
        p_order_id: 'order-1',
      })
    );
  });

  it('finalizes and refunds in one database transaction', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });

    await finalizePetrockLookup({
      body: { code: 'PETROCK_REJECTED', error: 'Rejected', success: false },
      leaseToken: 'lease-1',
      lookupId: 'lookup-1',
      providerStatus: 'reject',
      status: 404,
      supabaseAdmin: { rpc } as never,
      terminalStatus: 'refunded_not_found',
    });

    expect(rpc).toHaveBeenCalledWith(
      'finalize_petrock_imei_lookup',
      expect.objectContaining({
        p_cached_status: 404,
        p_lease_token: 'lease-1',
        p_lookup_id: 'lookup-1',
        p_terminal_status: 'refunded_not_found',
      })
    );
  });

  it('passes a null lease token for an unclaimed initial submission', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });

    await recordPetrockSubmission({
      lookupId: 'lookup-1',
      nextPollAt: '2026-07-10T12:00:02.000Z',
      orderId: 'order-1',
      providerStatus: 'new',
      supabaseAdmin: { rpc } as never,
    });

    expect(rpc).toHaveBeenCalledWith(
      'record_petrock_imei_submission',
      expect.objectContaining({ p_lease_token: null })
    );
  });

  it('claims and reschedules a customer poll with the same lease token', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: [
          {
            id: 'lookup-1',
            identifier_ciphertext: 'ciphertext',
            lease_token: 'lease-1',
            provider_order_id: 'order-1',
            status: 'pending_provider',
            tier: 'blacklist',
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({ data: true, error: null });
    const supabaseAdmin = { rpc } as never;

    await expect(
      claimPetrockLookupPoll({
        customerId: 'customer-1',
        leaseToken: 'lease-1',
        lookupId: 'lookup-1',
        merchantId: 'merchant-1',
        supabaseAdmin,
      })
    ).resolves.toMatchObject({ provider_order_id: 'order-1' });
    await expect(
      reschedulePetrockLookupPoll({
        leaseToken: 'lease-1',
        lookupId: 'lookup-1',
        nextPollAt: '2026-07-10T12:00:05.000Z',
        providerStatus: 'in-process',
        supabaseAdmin,
      })
    ).resolves.toBe(true);
  });

  describe('a failed check paid from the PiggyVest wallet', () => {
    const refusal = {
      code: '55000',
      message: 'petrock_imei_wallet_refund_not_owed',
    };
    const finalizeInput = (rpc: ReturnType<typeof vi.fn>) => ({
      body: { success: false } as never,
      leaseToken: 'lease-1',
      lookupId: 'lookup-1',
      providerStatus: 'rejected',
      status: 502,
      supabaseAdmin: { rpc } as never,
      terminalStatus: 'refunded_error' as const,
    });

    it('opens the PiggyVest refund under the lease, then saves the failure', async () => {
      const rpc = vi
        .fn()
        .mockResolvedValueOnce({ data: null, error: refusal })
        .mockResolvedValueOnce({ data: true, error: null });
      const openWalletRefund = vi.fn().mockResolvedValue('refund_owed');
      await expect(
        finalizePetrockLookup({ ...finalizeInput(rpc), openWalletRefund })
      ).resolves.toBe(true);
      expect(openWalletRefund).toHaveBeenCalledWith({
        leaseToken: 'lease-1',
        lookupId: 'lookup-1',
      });
      expect(rpc).toHaveBeenCalledTimes(2);
      // Saved with the PiggyVest refund marker the app reads (Codex P2).
      expect(rpc.mock.calls[1][1]).toMatchObject({
        p_cached_response: { success: false, refund: 'piggyvest_wallet' },
      });
      expect(rpc.mock.calls[0][1].p_cached_response).not.toHaveProperty(
        'refund'
      );
    });

    it('an already owed refund is saved too (exactly once in the ledger)', async () => {
      const rpc = vi
        .fn()
        .mockResolvedValueOnce({ data: null, error: refusal })
        .mockResolvedValueOnce({ data: true, error: null });
      const openWalletRefund = vi.fn().mockResolvedValue('duplicate');
      await expect(
        finalizePetrockLookup({ ...finalizeInput(rpc), openWalletRefund })
      ).resolves.toBe(true);
    });

    it('a refund this caller may not open saves nothing and raises', async () => {
      const rpc = vi.fn().mockResolvedValue({ data: null, error: refusal });
      const openWalletRefund = vi.fn().mockResolvedValue('conflict');
      await expect(
        finalizePetrockLookup({ ...finalizeInput(rpc), openWalletRefund })
      ).rejects.toEqual(refusal);
      expect(rpc).toHaveBeenCalledTimes(1);
    });

    it('a completed result never opens a refund', async () => {
      const notDelivering = {
        code: '55000',
        message: 'petrock_imei_wallet_payment_not_delivering',
      };
      const rpc = vi
        .fn()
        .mockResolvedValue({ data: null, error: notDelivering });
      const openWalletRefund = vi.fn();
      await expect(
        finalizePetrockLookup({
          ...finalizeInput(rpc),
          openWalletRefund,
          terminalStatus: 'completed',
        })
      ).rejects.toEqual(notDelivering);
      expect(openWalletRefund).not.toHaveBeenCalled();
    });

    it('a store-credit failure (any other error) never touches the wallet', async () => {
      const other = {
        code: 'P0001',
        message: 'no_imei_wallet_payment_to_refund',
      };
      const rpc = vi.fn().mockResolvedValue({ data: null, error: other });
      const openWalletRefund = vi.fn();
      await expect(
        finalizePetrockLookup({ ...finalizeInput(rpc), openWalletRefund })
      ).rejects.toEqual(other);
      expect(openWalletRefund).not.toHaveBeenCalled();
    });
  });
});
