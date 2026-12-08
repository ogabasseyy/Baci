import type {
  CapabilityDescriptor,
  SurfacePolicy,
} from '@baci/shared/contracts';
import {
  readSurfacePolicy,
  SYNC_CAPABILITY_EXEC,
} from './capability-read-descriptors';

function proposeSurfacePolicy(
  permissions: SurfacePolicy['permissions'],
  surface: 'admin_assistant' | 'external_mcp'
): SurfacePolicy {
  return {
    enabled: true,
    permissions,
    approval:
      surface === 'external_mcp' ? 'delegated_approval' : 'merchant_approval',
    autonomy: 'never',
    authentication: surface === 'external_mcp' ? 'scoped_oauth' : 'session',
    outputPolicy: surface === 'external_mcp' ? 'redacted_pii' : 'full',
  };
}

/**
 * Restricted finance/staff surface policy: `admin_interactive` is reserved
 * exclusively for direct human UI gestures verified with server-side step-up
 * 2FA (never AI/agent-initiated calls). All agent/automation surfaces
 * (`admin_assistant`, `external_mcp`, `voice_assistant`, `automation`) are
 * disabled (`autonomy: 'never'`) and may only emit a deep link to Baci Admin.
 */
function restrictedInteractiveOnly(
  permissions: SurfacePolicy['permissions'],
  deepLinkPath: string,
  requireAllPermissions = false
): CapabilityDescriptor['surfaces'] {
  return {
    admin_interactive: {
      enabled: true,
      permissions,
      ...(requireAllPermissions ? { requireAllPermissions: true } : {}),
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
      deepLinkPath,
    },
  };
}

export const WRITE_CAPABILITY_DESCRIPTORS: readonly CapabilityDescriptor[] = [
  {
    id: 'proposeOrderStatusUpdate',
    version: 1,
    department: 'orders',
    description:
      'Create a server-sealed approval proposal to update order shipping status.',
    risk: 'medium',
    effect: 'propose',
    execution: SYNC_CAPABILITY_EXEC,
    idempotency: 'server_sealed_approval',
    auditPolicy: 'immutable_full',
    estimatedCostMicros: 0,
    emitsEvents: ['merchant_agent.approval.proposed'],
    surfaces: {
      admin_assistant: proposeSurfacePolicy(
        [{ resource: 'orders', action: 'edit' }],
        'admin_assistant'
      ),
      external_mcp: proposeSurfacePolicy(
        [{ resource: 'orders', action: 'edit' }],
        'external_mcp'
      ),
    },
  },
  {
    id: 'proposeSelfFulfillOrder',
    version: 1,
    department: 'shipping',
    description:
      'Create a server-sealed approval proposal for self-fulfillment dispatch.',
    risk: 'medium',
    effect: 'propose',
    execution: SYNC_CAPABILITY_EXEC,
    idempotency: 'server_sealed_approval',
    auditPolicy: 'immutable_full',
    estimatedCostMicros: 0,
    emitsEvents: ['merchant_agent.approval.proposed'],
    surfaces: {
      admin_assistant: proposeSurfacePolicy(
        [{ resource: 'orders', action: 'fulfill' }],
        'admin_assistant'
      ),
      external_mcp: proposeSurfacePolicy(
        [{ resource: 'orders', action: 'fulfill' }],
        'external_mcp'
      ),
    },
  },
  {
    id: 'proposePaymentReminder',
    version: 1,
    department: 'orders',
    description:
      'Create a server-sealed approval proposal to send a customer payment reminder.',
    risk: 'medium',
    effect: 'propose',
    execution: SYNC_CAPABILITY_EXEC,
    idempotency: 'server_sealed_approval',
    auditPolicy: 'immutable_full',
    estimatedCostMicros: 1_000,
    emitsEvents: ['merchant_agent.approval.proposed'],
    surfaces: {
      admin_assistant: proposeSurfacePolicy(
        [{ resource: 'orders', action: 'edit' }],
        'admin_assistant'
      ),
      external_mcp: proposeSurfacePolicy(
        [{ resource: 'orders', action: 'edit' }],
        'external_mcp'
      ),
    },
  },
  {
    id: 'proposeProductStockOrPriceAdjustment',
    version: 1,
    department: 'catalog',
    description:
      'Create a server-sealed approval proposal to adjust simple product stock or price.',
    risk: 'medium',
    effect: 'propose',
    execution: SYNC_CAPABILITY_EXEC,
    idempotency: 'server_sealed_approval',
    auditPolicy: 'immutable_full',
    estimatedCostMicros: 0,
    emitsEvents: ['merchant_agent.approval.proposed'],
    surfaces: {
      admin_assistant: proposeSurfacePolicy(
        [
          { resource: 'products', action: 'edit' },
          { resource: 'products', action: 'manage_inventory' },
        ],
        'admin_assistant'
      ),
      external_mcp: proposeSurfacePolicy(
        [
          { resource: 'products', action: 'edit' },
          { resource: 'products', action: 'manage_inventory' },
        ],
        'external_mcp'
      ),
    },
  },
  {
    id: 'prepareManualOrderDraft',
    version: 1,
    department: 'orders',
    description:
      'Build a Tier 3 editable manual order draft card for merchant review.',
    risk: 'low',
    effect: 'draft',
    execution: SYNC_CAPABILITY_EXEC,
    idempotency: 'none',
    auditPolicy: 'standard',
    estimatedCostMicros: 0,
    emitsEvents: [],
    surfaces: {
      admin_assistant: readSurfacePolicy([
        { resource: 'orders', action: 'create' },
      ]),
    },
  },
  {
    id: 'prepareProductDraft',
    version: 1,
    department: 'catalog',
    description:
      'Build a Tier 3 editable product listing draft card for merchant review.',
    risk: 'low',
    effect: 'draft',
    execution: SYNC_CAPABILITY_EXEC,
    idempotency: 'none',
    auditPolicy: 'standard',
    estimatedCostMicros: 0,
    emitsEvents: [],
    surfaces: {
      admin_assistant: readSurfacePolicy([
        { resource: 'products', action: 'create' },
      ]),
    },
  },
  {
    id: 'approveRefund',
    version: 1,
    department: 'finance',
    description: 'Approve and disburse an order refund.',
    risk: 'restricted',
    effect: 'execute',
    execution: SYNC_CAPABILITY_EXEC,
    idempotency: 'client_key',
    auditPolicy: 'immutable_full',
    estimatedCostMicros: 0,
    emitsEvents: ['finance.refund.approved'],
    surfaces: restrictedInteractiveOnly(
      [
        { resource: 'orders', action: 'edit' },
        { resource: 'settings', action: 'edit' },
      ],
      '/(admin)/orders',
      true
    ),
  },
  {
    id: 'changePayoutBank',
    version: 1,
    department: 'finance',
    description: 'Change merchant payout settlement bank account.',
    risk: 'restricted',
    effect: 'execute',
    execution: SYNC_CAPABILITY_EXEC,
    idempotency: 'client_key',
    auditPolicy: 'immutable_full',
    estimatedCostMicros: 0,
    emitsEvents: ['finance.payout_bank.changed'],
    surfaces: restrictedInteractiveOnly(
      [{ resource: 'settings', action: 'edit' }],
      '/(admin)/settings/payouts'
    ),
  },
  {
    id: 'grantStaffPermissions',
    version: 1,
    department: 'settings',
    description: 'Grant or elevate staff member RBAC permissions.',
    risk: 'restricted',
    effect: 'execute',
    execution: SYNC_CAPABILITY_EXEC,
    idempotency: 'client_key',
    auditPolicy: 'immutable_full',
    estimatedCostMicros: 0,
    emitsEvents: ['settings.staff_permissions.updated'],
    surfaces: restrictedInteractiveOnly(
      [{ resource: 'staff', action: 'manage' }],
      '/(admin)/settings/staff'
    ),
  },
];
