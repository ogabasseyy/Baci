import type {
  CapabilityDescriptor,
  SurfacePolicy,
} from '@baci/shared/contracts';

export const SYNC_CAPABILITY_EXEC = {
  mode: 'sync' as const,
  cancellable: false,
  supportsProgress: false,
  supportsPartialResults: false,
};

export function readSurfacePolicy(
  permissions: SurfacePolicy['permissions'],
  opts?: {
    requireAllPermissions?: boolean;
    authentication?: SurfacePolicy['authentication'];
    outputPolicy?: SurfacePolicy['outputPolicy'];
  }
): SurfacePolicy {
  return {
    enabled: true,
    permissions,
    ...(opts?.requireAllPermissions ? { requireAllPermissions: true } : {}),
    approval: 'none',
    autonomy: 'always_read',
    authentication: opts?.authentication ?? 'session',
    outputPolicy: opts?.outputPolicy ?? 'full',
  };
}

export const READ_CAPABILITY_DESCRIPTORS: readonly CapabilityDescriptor[] = [
  {
    id: 'getDailyBriefing',
    version: 1,
    department: 'executive',
    description:
      'Daily briefing (orders, failed checkouts, revenue, low-stock summary) filtered to authorized sections and branch scope.',
    risk: 'low',
    effect: 'read',
    execution: SYNC_CAPABILITY_EXEC,
    idempotency: 'none',
    auditPolicy: 'minimal',
    estimatedCostMicros: 0,
    emitsEvents: [],
    surfaces: {
      admin_interactive: readSurfacePolicy(
        [
          { resource: 'orders', action: 'view' },
          { resource: 'analytics', action: 'view' },
          { resource: 'products', action: 'view' },
        ],
        { requireAllPermissions: true }
      ),
      admin_assistant: readSurfacePolicy(
        [
          { resource: 'orders', action: 'view' },
          { resource: 'analytics', action: 'view' },
          { resource: 'products', action: 'view' },
        ],
        { requireAllPermissions: true }
      ),
      external_mcp: readSurfacePolicy(
        [
          { resource: 'orders', action: 'view' },
          { resource: 'analytics', action: 'view' },
          { resource: 'products', action: 'view' },
        ],
        {
          requireAllPermissions: true,
          authentication: 'scoped_oauth',
          outputPolicy: 'summary_only',
        }
      ),
      automation: readSurfacePolicy(
        [
          { resource: 'orders', action: 'view' },
          { resource: 'analytics', action: 'view' },
          { resource: 'products', action: 'view' },
        ],
        {
          requireAllPermissions: true,
          authentication: 'scoped_oauth',
          outputPolicy: 'summary_only',
        }
      ),
    },
  },
  {
    id: 'getFailedCheckouts',
    version: 1,
    department: 'orders',
    description: 'List unpaid or failed checkouts eligible for follow-up.',
    risk: 'low',
    effect: 'read',
    execution: SYNC_CAPABILITY_EXEC,
    idempotency: 'none',
    auditPolicy: 'minimal',
    estimatedCostMicros: 0,
    emitsEvents: [],
    surfaces: {
      admin_interactive: readSurfacePolicy([
        { resource: 'orders', action: 'view' },
      ]),
      admin_assistant: readSurfacePolicy([
        { resource: 'orders', action: 'view' },
      ]),
      external_mcp: readSurfacePolicy(
        [{ resource: 'orders', action: 'view' }],
        {
          authentication: 'scoped_oauth',
          outputPolicy: 'redacted_pii',
        }
      ),
    },
  },
  {
    id: 'listOrders',
    version: 1,
    department: 'orders',
    description:
      'List merchant orders filtered by branch, payment/shipping status, or search query.',
    risk: 'low',
    effect: 'read',
    execution: SYNC_CAPABILITY_EXEC,
    idempotency: 'none',
    auditPolicy: 'minimal',
    estimatedCostMicros: 0,
    emitsEvents: [],
    surfaces: {
      admin_interactive: readSurfacePolicy([
        { resource: 'orders', action: 'view' },
      ]),
      admin_assistant: readSurfacePolicy([
        { resource: 'orders', action: 'view' },
      ]),
      external_mcp: readSurfacePolicy(
        [{ resource: 'orders', action: 'view' }],
        {
          authentication: 'scoped_oauth',
          outputPolicy: 'redacted_pii',
        }
      ),
    },
  },
  {
    id: 'getOrderDetails',
    version: 1,
    department: 'orders',
    description: 'Retrieve a single order with items and shipment summary.',
    risk: 'low',
    effect: 'read',
    execution: SYNC_CAPABILITY_EXEC,
    idempotency: 'none',
    auditPolicy: 'minimal',
    estimatedCostMicros: 0,
    emitsEvents: [],
    surfaces: {
      admin_interactive: readSurfacePolicy([
        { resource: 'orders', action: 'view' },
      ]),
      admin_assistant: readSurfacePolicy([
        { resource: 'orders', action: 'view' },
      ]),
      external_mcp: readSurfacePolicy(
        [{ resource: 'orders', action: 'view' }],
        {
          authentication: 'scoped_oauth',
          outputPolicy: 'redacted_pii',
        }
      ),
    },
  },
  {
    id: 'searchProducts',
    version: 1,
    department: 'catalog',
    description:
      'Search products by name, SKU, or low-stock status with effective variant and offer stock.',
    risk: 'low',
    effect: 'read',
    execution: SYNC_CAPABILITY_EXEC,
    idempotency: 'none',
    auditPolicy: 'minimal',
    estimatedCostMicros: 0,
    emitsEvents: [],
    surfaces: {
      admin_interactive: readSurfacePolicy([
        { resource: 'products', action: 'view' },
      ]),
      admin_assistant: readSurfacePolicy([
        { resource: 'products', action: 'view' },
      ]),
      external_mcp: readSurfacePolicy(
        [{ resource: 'products', action: 'view' }],
        {
          authentication: 'scoped_oauth',
          outputPolicy: 'redacted_pii',
        }
      ),
      automation: readSurfacePolicy(
        [{ resource: 'products', action: 'view' }],
        {
          authentication: 'scoped_oauth',
          outputPolicy: 'summary_only',
        }
      ),
    },
  },
  {
    id: 'navigateToScreen',
    version: 1,
    department: 'executive',
    description: 'Return a typed deep-link card for an admin screen.',
    risk: 'low',
    effect: 'read',
    execution: SYNC_CAPABILITY_EXEC,
    idempotency: 'none',
    auditPolicy: 'minimal',
    estimatedCostMicros: 0,
    emitsEvents: [],
    // Intentionally admin_assistant-only: renders an in-chat navigation button card.
    // Interactive admin screens navigate natively via Expo Router / Next.js Link.
    surfaces: {
      admin_assistant: readSurfacePolicy([]),
    },
  },
];
