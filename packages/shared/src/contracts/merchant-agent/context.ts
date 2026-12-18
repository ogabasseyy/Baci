import { z } from 'zod';

export const MERCHANT_AGENT_CONTRACT_VERSION = '2026-11-29' as const;

export const agentSurfaceSchema = z.enum(['mobile-admin', 'web-dashboard']);
export type AgentSurface = z.infer<typeof agentSurfaceSchema>;

export const agentScreenIdSchema = z.enum([
  'home',
  'orders',
  'order_detail',
  'products',
  'product_detail',
]);
export type AgentScreenId = z.infer<typeof agentScreenIdSchema>;

export const agentMetricScopeSchema = z.enum(['branch', 'merchant_wide']);
export type AgentMetricScope = z.infer<typeof agentMetricScopeSchema>;

export const productTrackingModeSchema = z.enum([
  'count',
  'unmanaged',
  'serialized_strict',
  'serialized_then_unlimited',
]);
export type ProductTrackingMode = z.infer<typeof productTrackingModeSchema>;

export const agentScreenContextSchema = z.object({
  contractVersion: z.literal(MERCHANT_AGENT_CONTRACT_VERSION).optional(),
  surface: agentSurfaceSchema,
  screen: agentScreenIdSchema,
  entityId: z.string().uuid().optional(),
  entityLabel: z.string().trim().max(160).optional(),
  branchId: z.string().uuid().nullable().optional(),
  branchName: z.string().trim().max(120).optional(),
  timezoneOffsetMinutes: z.number().int().min(-840).max(840).optional(),
  activeFilters: z.record(z.string(), z.string().max(120)).optional(),
  visibleSummary: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .optional(),
});
export type AgentScreenContext = z.infer<typeof agentScreenContextSchema>;

export const agentNavigateRouteSchema = z.enum([
  '/(admin)/(tabs)',
  '/(admin)/(tabs)/orders',
  '/(admin)/order/[id]',
  '/(admin)/(tabs)/products',
  '/(admin)/product/[id]',
]);
export type AgentNavigateRoute = z.infer<typeof agentNavigateRouteSchema>;

const PARAMETERIZED_AGENT_ROUTES = new Set<AgentNavigateRoute>([
  '/(admin)/order/[id]',
  '/(admin)/product/[id]',
]);

function validateNavigationEntityId(
  value: { route: AgentNavigateRoute; entityId?: string },
  ctx: z.RefinementCtx
): void {
  if (PARAMETERIZED_AGENT_ROUTES.has(value.route) && !value.entityId) {
    ctx.addIssue({
      code: 'custom',
      path: ['entityId'],
      message: `entityId (UUID) is required for route ${value.route}`,
    });
  }
}

export const agentNavigateParamsSchema = z
  .object({
    route: agentNavigateRouteSchema,
    entityId: z.string().uuid().optional(),
  })
  .superRefine(validateNavigationEntityId);
export type AgentNavigateParams = z.infer<typeof agentNavigateParamsSchema>;

export const agentNavigateTargetSchema = z
  .object({
    route: agentNavigateRouteSchema,
    entityId: z.string().uuid().optional(),
    label: z.string().trim().min(1).max(120),
  })
  .superRefine(validateNavigationEntityId);
export type AgentNavigateTarget = z.infer<typeof agentNavigateTargetSchema>;

export function resolveAgentNavigateHref(input: unknown): string | null {
  const parsed = agentNavigateParamsSchema.safeParse(input);
  if (!parsed.success) return null;
  if (PARAMETERIZED_AGENT_ROUTES.has(parsed.data.route)) {
    if (!parsed.data.entityId) return null;
    return parsed.data.route.replace(
      '[id]',
      encodeURIComponent(parsed.data.entityId)
    );
  }
  return parsed.data.route;
}
