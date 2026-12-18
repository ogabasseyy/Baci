import { approvalProposalOutputSchema } from '@baci/shared/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createMerchantAgentApproval } from './approval-create';
import type { MerchantAgentAuthContext } from './auth-context';

describe('createMerchantAgentApproval output contract alignment', () => {
  it('bounds long reason diffs and long product titles so approvalProposalOutputSchema.safeParse always succeeds', async () => {
    vi.stubEnv(
      'MERCHANT_AGENT_RPC_SECRET',
      'test-proof-secret-32-chars-minimum!!'
    );
    const rpcSpy = vi.fn(async () => ({
      data: {
        approval_id: '22222222-2222-4222-8222-222222222222',
        expires_at: '2026-12-06T22:00:00.000Z',
      },
      error: null,
    }));

    const ctx: MerchantAgentAuthContext = {
      supabase: {
        rpc: rpcSpy,
      } as unknown as MerchantAgentAuthContext['supabase'],
      userId: '11111111-1111-4111-8111-111111111111',
      merchantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      merchantSlug: 'pilot-store',
      businessName: 'Pilot Store',
      access: {
        merchantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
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

    const longReason = 'R'.repeat(480);
    const longProductName = 'P'.repeat(180);

    const proposal = await createMerchantAgentApproval(ctx, {
      toolName: 'updateOrderStatus',
      args: {
        orderId: '33333333-3333-4333-8333-333333333333',
        targetStatus: 'cancelled',
        reason: longReason,
      },
      expectedState: { shipping_status: 'pending' },
      displayedDiff: [{ label: 'Reason', before: '—', after: longReason }],
      title: `Update ${longProductName}`,
      summary: `Summary ${'S'.repeat(450)}`,
      severity: 'destructive',
      targetLabel: `Target ${'T'.repeat(160)}`,
      targetId: '33333333-3333-4333-8333-333333333333',
      warnings: ['W'.repeat(300)],
    });

    const parsed = approvalProposalOutputSchema.safeParse(proposal);
    expect(parsed.success).toBe(true);
    expect(proposal.title.length).toBeLessThanOrEqual(140);
    expect(proposal.summary.length).toBeLessThanOrEqual(400);
    expect(proposal.targetLabel.length).toBeLessThanOrEqual(120);
    expect(proposal.diff[0]?.after.length).toBeLessThanOrEqual(240);
    expect(proposal.warnings?.[0]?.length).toBeLessThanOrEqual(240);

    vi.unstubAllEnvs();
  });
});
