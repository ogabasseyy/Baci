import { describe, expect, it } from 'vitest';
import {
  billingPolicySchema,
  capabilityDescriptorSchema,
  capabilitySurfaceSchema,
  domainOutboxEventSchema,
} from './capabilities';

describe('merchant-agent capability contracts', () => {
  it('distinguishes admin_interactive and admin_assistant in the canonical surface union', () => {
    expect(capabilitySurfaceSchema.options).toEqual([
      'admin_interactive',
      'admin_assistant',
      'external_mcp',
      'voice_assistant',
      'automation',
    ]);
  });

  it('validates a capability descriptor with partial per-surface policies (deny-by-default)', () => {
    const parsed = capabilityDescriptorSchema.parse({
      id: 'changePayoutBank',
      version: 1,
      department: 'finance',
      description: 'Update merchant payout settlement account',
      risk: 'restricted',
      effect: 'execute',
      execution: {
        mode: 'sync',
        cancellable: false,
        supportsProgress: false,
        supportsPartialResults: false,
      },
      idempotency: 'client_key',
      auditPolicy: 'immutable_full',
      surfaces: {
        admin_interactive: {
          enabled: true,
          permissions: [{ resource: 'settings', action: 'edit' }],
          approval: 'none',
          autonomy: 'never',
          authentication: 'step_up_2fa',
          outputPolicy: 'full',
        },
        admin_assistant: {
          enabled: false,
          permissions: [],
          approval: 'merchant_approval',
          autonomy: 'never',
          authentication: 'step_up_2fa',
          outputPolicy: 'summary_only',
          deepLinkPath: '/(admin)/settings/payouts',
        },
      },
    });

    expect(parsed.surfaces.admin_interactive?.enabled).toBe(true);
    expect(parsed.surfaces.admin_assistant?.enabled).toBe(false);
    expect(parsed.surfaces.admin_assistant?.deepLinkPath).toBe(
      '/(admin)/settings/payouts'
    );
    expect(parsed.surfaces.external_mcp).toBeUndefined();
    expect(parsed.estimatedCostMicros).toBe(0);
    expect(parsed.emitsEvents).toEqual([]);
  });

  it('validates billing policies and domain outbox event envelopes', () => {
    expect(billingPolicySchema.options).toEqual([
      'baci_funded',
      'merchant_funded',
      'hybrid',
    ]);

    const event = domainOutboxEventSchema.parse({
      eventType: 'merchant_agent.approval.proposed',
      eventVersion: 1,
      aggregateType: 'order',
      aggregateId: 'ord-123',
      capabilityId: 'proposePaymentReminder',
      capabilityVersion: 1,
      surface: 'admin_assistant',
      payload: { orderId: 'ord-123' },
    });

    expect(event.surface).toBe('admin_assistant');
    expect(event.capabilityVersion).toBe(1);
  });
});
