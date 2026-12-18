import { z } from 'zod';

export const capabilitySurfaceSchema = z.enum([
  'admin_interactive',
  'admin_assistant',
  'external_mcp',
  'voice_assistant',
  'automation',
]);
export type CapabilitySurface = z.infer<typeof capabilitySurfaceSchema>;

export const capabilityDepartmentSchema = z.enum([
  'executive',
  'orders',
  'catalog',
  'marketing',
  'customers',
  'finance',
  'shipping',
  'settings',
]);
export type CapabilityDepartment = z.infer<typeof capabilityDepartmentSchema>;

export const approvalPolicySchema = z.enum([
  'none',
  'merchant_approval',
  'delegated_approval',
]);
export type ApprovalPolicy = z.infer<typeof approvalPolicySchema>;

export const autonomyPolicySchema = z.enum([
  'never',
  'merchant_allowlist',
  'always_read',
]);
export type AutonomyPolicy = z.infer<typeof autonomyPolicySchema>;

export const authenticationPolicySchema = z.enum([
  'session',
  'scoped_oauth',
  'step_up_2fa',
]);
export type AuthenticationPolicy = z.infer<typeof authenticationPolicySchema>;

export const dataExposurePolicySchema = z.enum([
  'full',
  'redacted_pii',
  'summary_only',
]);
export type DataExposurePolicy = z.infer<typeof dataExposurePolicySchema>;

export const capabilityRiskSchema = z.enum([
  'low',
  'medium',
  'high',
  'restricted',
]);
export type CapabilityRisk = z.infer<typeof capabilityRiskSchema>;

export const capabilityEffectSchema = z.enum([
  'read',
  'draft',
  'propose',
  'execute',
]);
export type CapabilityEffect = z.infer<typeof capabilityEffectSchema>;

export const billingPolicySchema = z.enum([
  'baci_funded',
  'merchant_funded',
  'hybrid',
]);
export type BillingPolicy = z.infer<typeof billingPolicySchema>;

export const capabilityPermissionSchema = z.object({
  resource: z.string().min(1),
  action: z.string().min(1),
});
export type CapabilityPermission = z.infer<typeof capabilityPermissionSchema>;

export const surfacePolicySchema = z.object({
  enabled: z.boolean(),
  permissions: z.array(capabilityPermissionSchema),
  /** When true, caller must hold ALL permissions; when false (default), any matching permission suffices. */
  requireAllPermissions: z.boolean().optional(),
  approval: approvalPolicySchema,
  autonomy: autonomyPolicySchema,
  authentication: authenticationPolicySchema,
  outputPolicy: dataExposurePolicySchema,
  /** Optional native/web deep-link path returned when an assistant surface is denied direct execution. */
  deepLinkPath: z.string().min(1).optional(),
});
export type SurfacePolicy = z.infer<typeof surfacePolicySchema>;

export const capabilityExecutionConfigSchema = z.object({
  mode: z.enum(['sync', 'async']),
  cancellable: z.boolean(),
  supportsProgress: z.boolean(),
  supportsPartialResults: z.boolean(),
});
export type CapabilityExecutionConfig = z.infer<
  typeof capabilityExecutionConfigSchema
>;

export const capabilityIdempotencyPolicySchema = z.enum([
  'none',
  'client_key',
  'server_sealed_approval',
]);
export type CapabilityIdempotencyPolicy = z.infer<
  typeof capabilityIdempotencyPolicySchema
>;

export const capabilityAuditPolicySchema = z.enum([
  'minimal',
  'standard',
  'immutable_full',
]);
export type CapabilityAuditPolicy = z.infer<typeof capabilityAuditPolicySchema>;

export const capabilityDescriptorSchema = z.object({
  id: z.string().min(1),
  version: z.number().int().min(1),
  department: capabilityDepartmentSchema,
  description: z.string().min(1),
  risk: capabilityRiskSchema,
  effect: capabilityEffectSchema,
  execution: capabilityExecutionConfigSchema,
  idempotency: capabilityIdempotencyPolicySchema,
  auditPolicy: capabilityAuditPolicySchema,
  surfaces: z.partialRecord(capabilitySurfaceSchema, surfacePolicySchema),
  /** Optional estimated external/billable cost in USD micros (1 USD = 1_000_000 micros). */
  estimatedCostMicros: z.number().int().min(0).default(0),
  /** Domain event types emitted to the transactional outbox on execution. */
  emitsEvents: z.array(z.string().min(1)).default([]),
});
export type CapabilityDescriptor = z.infer<typeof capabilityDescriptorSchema>;

export const domainOutboxEventSchema = z.object({
  eventType: z.string().min(1).max(120),
  eventVersion: z.number().int().min(1).default(1),
  aggregateType: z.string().min(1).max(80),
  aggregateId: z.string().min(1).max(120),
  capabilityId: z.string().min(1).max(120),
  capabilityVersion: z.number().int().min(1),
  surface: capabilitySurfaceSchema,
  branchId: z.string().uuid().nullable().optional(),
  payload: z.record(z.string(), z.unknown()),
});
export type DomainOutboxEvent = z.infer<typeof domainOutboxEventSchema>;
