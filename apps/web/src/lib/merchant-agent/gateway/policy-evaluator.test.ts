import { describe, expect, it } from 'vitest';
import type { UserAccess } from '@/lib/api-auth';
import { getCapabilityDescriptor } from './capability-registry';
import {
  evaluateCapabilityPolicy,
  STEP_UP_AUTH_MAX_AGE_MS,
} from './policy-evaluator';

const OWNER_ACCESS: UserAccess = {
  merchantId: 'm-1',
  role: 'owner',
  isOwner: true,
  isStaff: false,
  permissions: { full_access: { all: true } },
};

const VIEWER_ACCESS: UserAccess = {
  merchantId: 'm-1',
  role: 'viewer',
  isOwner: false,
  isStaff: true,
  permissions: { orders: { view: true } },
};

function requireCap(id: string) {
  const cap = getCapabilityDescriptor(id);
  if (!cap) throw new Error(`Missing capability ${id}`);
  return cap;
}

describe('evaluateCapabilityPolicy', () => {
  it('denies undefined surfaces by default and returns deepLinkPath for restricted assistant capabilities', () => {
    const payoutCap = requireCap('changePayoutBank');

    const assistantDecision = evaluateCapabilityPolicy({
      capability: payoutCap,
      surface: 'admin_assistant',
      access: OWNER_ACCESS,
      stepUpVerifiedAtMs: Date.now(),
    });
    expect(assistantDecision).toEqual({
      allowed: false,
      code: 'SURFACE_NOT_ENABLED',
      message: expect.stringContaining('Complete it in Baci Admin'),
      deepLinkPath: '/dashboard/settings/payments',
    });

    const mcpDecision = evaluateCapabilityPolicy({
      capability: payoutCap,
      surface: 'external_mcp',
      access: OWNER_ACCESS,
      scopedOAuthVerified: true,
    });
    expect(mcpDecision.allowed).toBe(false);
    if (!mcpDecision.allowed) {
      expect(mcpDecision.code).toBe('SURFACE_NOT_ENABLED');
    }
  });

  it('enforces step-up 2FA independently of approvals on admin_interactive', () => {
    const payoutCap = requireCap('changePayoutBank');
    const now = 1_700_000_000_000;

    const missing2fa = evaluateCapabilityPolicy({
      capability: payoutCap,
      surface: 'admin_interactive',
      access: OWNER_ACCESS,
      stepUpVerifiedAtMs: null,
      nowMs: now,
    });
    expect(missing2fa.allowed).toBe(false);
    if (!missing2fa.allowed) {
      expect(missing2fa.code).toBe('STEP_UP_AUTH_REQUIRED');
    }

    const expired2fa = evaluateCapabilityPolicy({
      capability: payoutCap,
      surface: 'admin_interactive',
      access: OWNER_ACCESS,
      stepUpVerifiedAtMs: now - STEP_UP_AUTH_MAX_AGE_MS - 1,
      humanInteractiveVerified: true,
      nowMs: now,
    });
    expect(expired2fa).toMatchObject({
      allowed: false,
      code: 'STEP_UP_AUTH_REQUIRED',
    });

    const fresh2fa = evaluateCapabilityPolicy({
      capability: payoutCap,
      surface: 'admin_interactive',
      access: OWNER_ACCESS,
      stepUpVerifiedAtMs: now - 5_000,
      humanInteractiveVerified: true,
      nowMs: now,
    });
    expect(fresh2fa.allowed).toBe(true);
  });

  it('requires verified scoped OAuth on external_mcp and blocks capability version mismatch', () => {
    const reminderCap = requireCap('proposePaymentReminder');

    const unverifiedMcp = evaluateCapabilityPolicy({
      capability: reminderCap,
      surface: 'external_mcp',
      access: OWNER_ACCESS,
      scopedOAuthVerified: false,
    });
    expect(unverifiedMcp.allowed).toBe(false);
    if (!unverifiedMcp.allowed) {
      expect(unverifiedMcp.code).toBe('SCOPED_OAUTH_REQUIRED');
    }

    const versionMismatch = evaluateCapabilityPolicy({
      capability: reminderCap,
      surface: 'admin_assistant',
      access: OWNER_ACCESS,
      approvedCapabilityVersion: 99,
    });
    expect(versionMismatch.allowed).toBe(false);
    if (!versionMismatch.allowed) {
      expect(versionMismatch.code).toBe('CAPABILITY_VERSION_MISMATCH');
    }

    const lackingPerm = evaluateCapabilityPolicy({
      capability: reminderCap,
      surface: 'admin_assistant',
      access: VIEWER_ACCESS,
    });
    expect(lackingPerm.allowed).toBe(false);
    if (!lackingPerm.allowed) {
      expect(lackingPerm.code).toBe('INSUFFICIENT_PERMISSION');
    }
  });

  it('requires both orders:edit and settings:edit for approveRefund on admin_interactive', () => {
    const refundCap = requireCap('approveRefund');
    const ordersOnlyStaff: UserAccess = {
      merchantId: 'm-1',
      role: 'staff',
      isOwner: false,
      isStaff: true,
      permissions: { orders: { edit: true } },
    };

    const denied = evaluateCapabilityPolicy({
      capability: refundCap,
      surface: 'admin_interactive',
      access: ordersOnlyStaff,
      stepUpVerifiedAtMs: Date.now() - 1_000,
    });
    expect(denied).toMatchObject({
      allowed: false,
      code: 'INSUFFICIENT_PERMISSION',
    });

    const missingHumanGesture = evaluateCapabilityPolicy({
      capability: refundCap,
      surface: 'admin_interactive',
      access: OWNER_ACCESS,
      stepUpVerifiedAtMs: Date.now() - 1_000,
    });
    expect(missingHumanGesture).toMatchObject({
      allowed: false,
      code: 'STEP_UP_AUTH_REQUIRED',
    });

    const allowed = evaluateCapabilityPolicy({
      capability: refundCap,
      surface: 'admin_interactive',
      access: OWNER_ACCESS,
      stepUpVerifiedAtMs: Date.now() - 1_000,
      humanInteractiveVerified: true,
    });
    expect(allowed.allowed).toBe(true);

    const briefingCap = requireCap('getDailyBriefing');
    const productsOnlyStaff: UserAccess = {
      merchantId: 'm-1',
      role: 'staff',
      isOwner: false,
      isStaff: true,
      permissions: { products: { view: true } },
    };
    expect(
      evaluateCapabilityPolicy({
        capability: briefingCap,
        surface: 'admin_assistant',
        access: productsOnlyStaff,
      })
    ).toMatchObject({ allowed: false, code: 'INSUFFICIENT_PERMISSION' });

    const stockPriceCap = requireCap('proposeProductStockOrPriceAdjustment');
    const inventoryOnlyStaff: UserAccess = {
      merchantId: 'm-1',
      role: 'staff',
      isOwner: false,
      isStaff: true,
      permissions: { products: { manage_inventory: true } },
    };
    expect(
      evaluateCapabilityPolicy({
        capability: stockPriceCap,
        surface: 'admin_assistant',
        access: inventoryOnlyStaff,
        args: { productId: 'p-1', newPrice: 99_000 },
      })
    ).toMatchObject({ allowed: false, code: 'INSUFFICIENT_PERMISSION' });
    expect(
      evaluateCapabilityPolicy({
        capability: stockPriceCap,
        surface: 'admin_assistant',
        access: inventoryOnlyStaff,
        args: { productId: 'p-1', newStock: 10 },
      }).allowed
    ).toBe(true);
  });

  it('requires approvalId and approvedCapabilityVersion on approval-gated executions', () => {
    const reminderCap = requireCap('proposePaymentReminder');
    const missingVersion = evaluateCapabilityPolicy({
      capability: reminderCap,
      surface: 'admin_assistant',
      access: OWNER_ACCESS,
      approvalId: 'ap-123',
    });
    expect(missingVersion).toMatchObject({
      allowed: false,
      code: 'CAPABILITY_VERSION_REQUIRED',
    });

    const gatedExecCap = {
      ...requireCap('changePayoutBank'),
      surfaces: {
        admin_interactive: {
          enabled: true,
          permissions: [{ resource: 'settings', action: 'edit' }],
          approval: 'merchant_approval' as const,
          autonomy: 'never' as const,
          authentication: 'session' as const,
          outputPolicy: 'full' as const,
        },
      },
    };
    const missingApproval = evaluateCapabilityPolicy({
      capability: gatedExecCap,
      surface: 'admin_interactive',
      access: OWNER_ACCESS,
    });
    expect(missingApproval).toMatchObject({
      allowed: false,
      code: 'APPROVAL_REQUIRED',
    });

    const validApproval = evaluateCapabilityPolicy({
      capability: gatedExecCap,
      surface: 'admin_interactive',
      access: OWNER_ACCESS,
      approvalId: 'ap-456',
      approvedCapabilityVersion: 1,
    });
    expect(validApproval).toMatchObject({
      allowed: true,
      requiresApproval: true,
    });
  });
});
