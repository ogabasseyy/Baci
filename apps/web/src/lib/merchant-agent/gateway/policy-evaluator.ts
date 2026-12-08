import type {
  CapabilityDescriptor,
  CapabilitySurface,
  SurfacePolicy,
} from '@baci/shared/contracts';
import { hasPermission, type UserAccess } from '@/lib/api-auth';

export const STEP_UP_AUTH_MAX_AGE_MS = 10 * 60 * 1000; // 10 minutes

export interface PolicyEvaluationInput {
  capability: CapabilityDescriptor;
  surface: CapabilitySurface;
  access: UserAccess;
  /** Timestamp (epoch ms) of the caller's most recent 2FA/biometric step-up verification. */
  stepUpVerifiedAtMs?: number | null;
  /** True only when the call originated from a direct human Baci Admin UI route. */
  humanInteractiveVerified?: boolean;
  /** Whether an OAuth token was verified for scoped_oauth surfaces. */
  scopedOAuthVerified?: boolean;
  /** Approval record ID when executing a previously approved capability. */
  approvalId?: string | null;
  /** When executing a previously approved action, the capability version bound to the approval. */
  approvedCapabilityVersion?: number;
  /** Optional capability arguments for args-aware permission checks (e.g. price vs stock changes). */
  args?: Record<string, unknown>;
  /** Override current clock (epoch ms) for deterministic tests. */
  nowMs?: number;
}

export type PolicyDecision =
  | {
      allowed: true;
      policy: SurfacePolicy;
      requiresApproval: boolean;
    }
  | {
      allowed: false;
      code:
        | 'SURFACE_NOT_ENABLED'
        | 'INSUFFICIENT_PERMISSION'
        | 'STEP_UP_AUTH_REQUIRED'
        | 'SCOPED_OAUTH_REQUIRED'
        | 'APPROVAL_REQUIRED'
        | 'CAPABILITY_VERSION_REQUIRED'
        | 'CAPABILITY_VERSION_MISMATCH';
      message: string;
      deepLinkPath?: string;
    };

/**
 * Pure, deterministic Universal Execution Gateway policy evaluator.
 * Enforces:
 * 1. Deny-by-default per-surface enablement (admin_interactive !== admin_assistant)
 * 2. RBAC permission check
 * 3. Independent step-up 2FA gate (approval NEVER satisfies step-up auth)
 * 4. Independent scoped OAuth check for external_mcp
 * 5. Capability version binding when executing an approval
 */
export function evaluateCapabilityPolicy(
  input: PolicyEvaluationInput
): PolicyDecision {
  const { capability, surface, access } = input;
  const policy = capability.surfaces[surface];

  if (!policy?.enabled) {
    return {
      allowed: false,
      code: 'SURFACE_NOT_ENABLED',
      message: policy?.deepLinkPath
        ? `Capability "${capability.id}" cannot be executed directly on "${surface}". Complete it in Baci Admin.`
        : `Capability "${capability.id}" is not enabled for surface "${surface}".`,
      ...(policy?.deepLinkPath ? { deepLinkPath: policy.deepLinkPath } : {}),
    };
  }

  if (policy.permissions.length > 0) {
    const permitted = policy.requireAllPermissions
      ? policy.permissions.every((p) =>
          hasPermission(access, p.resource, p.action)
        )
      : policy.permissions.some((p) =>
          hasPermission(access, p.resource, p.action)
        );
    if (!permitted) {
      return {
        allowed: false,
        code: 'INSUFFICIENT_PERMISSION',
        message: `Caller lacks required permission for "${capability.id}".`,
      };
    }
  }

  // Match Phase 1 SQL private.merchant_agent_tool_permitted: price adjustments require products:edit.
  if (
    capability.id === 'proposeProductStockOrPriceAdjustment' &&
    input.args &&
    (input.args.newPrice !== undefined || input.args.price !== undefined) &&
    !hasPermission(access, 'products', 'edit')
  ) {
    return {
      allowed: false,
      code: 'INSUFFICIENT_PERMISSION',
      message:
        'Price adjustments require products:edit permission (manage_inventory only permits stock changes).',
    };
  }

  if (policy.authentication === 'step_up_2fa') {
    const now = input.nowMs ?? Date.now();
    const verifiedAt = input.stepUpVerifiedAtMs;
    const isFresh =
      typeof verifiedAt === 'number' &&
      Number.isFinite(verifiedAt) &&
      verifiedAt <= now &&
      now - verifiedAt <= STEP_UP_AUTH_MAX_AGE_MS;
    if (!isFresh) {
      return {
        allowed: false,
        code: 'STEP_UP_AUTH_REQUIRED',
        message: `Capability "${capability.id}" requires recent step-up 2FA verification.`,
      };
    }
    if (
      surface === 'admin_interactive' &&
      input.humanInteractiveVerified !== true
    ) {
      return {
        allowed: false,
        code: 'STEP_UP_AUTH_REQUIRED',
        message: `Capability "${capability.id}" requires a server-verified direct human UI gesture.`,
      };
    }
  }

  if (
    policy.authentication === 'scoped_oauth' &&
    input.scopedOAuthVerified !== true
  ) {
    return {
      allowed: false,
      code: 'SCOPED_OAUTH_REQUIRED',
      message: `Capability "${capability.id}" on "${surface}" requires verified scoped OAuth authentication.`,
    };
  }

  const hasApprovalId =
    typeof input.approvalId === 'string' && input.approvalId.trim().length > 0;
  const requiresBoundApproval =
    capability.effect === 'execute' && policy.approval !== 'none';

  if (requiresBoundApproval && !hasApprovalId) {
    return {
      allowed: false,
      code: 'APPROVAL_REQUIRED',
      message: `Capability "${capability.id}" requires an approved execution record on "${surface}".`,
    };
  }

  if (
    (requiresBoundApproval || hasApprovalId) &&
    input.approvedCapabilityVersion === undefined
  ) {
    return {
      allowed: false,
      code: 'CAPABILITY_VERSION_REQUIRED',
      message: `Approved execution of "${capability.id}" must supply approvedCapabilityVersion.`,
    };
  }

  if (
    input.approvedCapabilityVersion !== undefined &&
    input.approvedCapabilityVersion !== capability.version
  ) {
    return {
      allowed: false,
      code: 'CAPABILITY_VERSION_MISMATCH',
      message: `Approval was bound to capability version ${input.approvedCapabilityVersion}, but current version is ${capability.version}. Reapproval is required.`,
    };
  }

  return {
    allowed: true,
    policy,
    requiresApproval: policy.approval !== 'none',
  };
}
