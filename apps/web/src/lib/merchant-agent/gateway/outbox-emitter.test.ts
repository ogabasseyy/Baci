import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from '../auth-context';
import { emitMerchantAgentOutboxEvent } from './outbox-emitter';

function makeCtx(rpc: ReturnType<typeof vi.fn>): MerchantAgentAuthContext {
  return {
    supabase: { rpc } as unknown as MerchantAgentAuthContext['supabase'],
    userId: 'u-1',
    merchantId: 'm-1',
    merchantSlug: 'ogabassey',
    businessName: 'Ogabassey',
    access: {
      merchantId: 'm-1',
      role: 'owner',
      isOwner: true,
      isStaff: false,
      permissions: { full_access: { all: true } },
    },
    merchantMeta: {
      currency: 'NGN',
      supportEmail: null,
      emailSenderName: null,
      taxIdentificationNumber: null,
      cacRcNumber: null,
    },
  };
}

describe('emitMerchantAgentOutboxEvent', () => {
  beforeEach(() => {
    vi.stubEnv(
      'MERCHANT_AGENT_RPC_SECRET',
      'merchant_agent_test_secret_0123456789abcdef0123456789abcdef'
    );
  });

  it('emits a validated outbox event via server-proof-verified authenticated RPC', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { event_id: 'evt-123' },
      error: null,
    });

    const res = await emitMerchantAgentOutboxEvent(makeCtx(rpc), {
      eventType: 'merchant_agent.approval.proposed',
      eventVersion: 1,
      aggregateType: 'order',
      aggregateId: 'ord-1',
      capabilityId: 'proposePaymentReminder',
      capabilityVersion: 1,
      surface: 'admin_assistant',
      payload: { orderId: 'ord-1' },
    });

    expect(res).toEqual({ emitted: true, eventId: 'evt-123' });
    expect(rpc).toHaveBeenCalledWith(
      'emit_merchant_agent_outbox_event',
      expect.objectContaining({
        p_merchant_id: 'm-1',
        p_event_type: 'merchant_agent.approval.proposed',
        p_capability_id: 'proposePaymentReminder',
        p_capability_version: 1,
        p_surface: 'admin_assistant',
      })
    );
  });

  it('rejects invalid outbox events without calling RPC', async () => {
    const rpc = vi.fn();
    const res = await emitMerchantAgentOutboxEvent(makeCtx(rpc), {
      eventType: '',
      eventVersion: 1,
      aggregateType: 'order',
      aggregateId: 'ord-1',
      capabilityId: 'proposePaymentReminder',
      capabilityVersion: 1,
      surface: 'admin_assistant',
      payload: {},
    });

    expect(res.emitted).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
});
