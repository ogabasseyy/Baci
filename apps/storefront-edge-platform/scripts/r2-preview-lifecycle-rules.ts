const PREVIEW_LIFECYCLE_MAX_AGE_SECONDS = 86_400;
const MULTIPART_ABORT_MAX_AGE_SECONDS = 604_800;

const DEFAULT_MULTIPART_ABORT_RULE = {
  id: 'Default Multipart Abort Rule',
  enabled: true,
  conditions: { prefix: '' },
  abortMultipartUploadsTransition: {
    condition: {
      type: 'Age',
      maxAge: MULTIPART_ABORT_MAX_AGE_SECONDS,
    },
  },
} as const;

export const BACI_R2_PREVIEW_LIFECYCLE_RULES = [
  {
    id: 'expire-preview-release-snapshots',
    enabled: true,
    conditions: { prefix: 'previews/releases/' },
    deleteObjectsTransition: {
      condition: {
        type: 'Age',
        maxAge: PREVIEW_LIFECYCLE_MAX_AGE_SECONDS,
      },
    },
  },
  {
    id: 'expire-preview-routing-descriptors',
    enabled: true,
    conditions: { prefix: 'routing/previews/' },
    deleteObjectsTransition: {
      condition: {
        type: 'Age',
        maxAge: PREVIEW_LIFECYCLE_MAX_AGE_SECONDS,
      },
    },
  },
] as const;

const MANAGED_PREVIEW_RULE_IDS = new Set<string>(
  BACI_R2_PREVIEW_LIFECYCLE_RULES.map((rule) => rule.id)
);

export function mergeBaciR2LifecycleRules(
  existingRules: ReadonlyArray<Record<string, unknown>> | undefined
): ReadonlyArray<Record<string, unknown>> {
  const preserved = (existingRules ?? []).filter(
    (rule) =>
      typeof rule.id !== 'string' || !MANAGED_PREVIEW_RULE_IDS.has(rule.id)
  );
  const hasMultipartAbort = preserved.some((rule) =>
    Boolean(rule.abortMultipartUploadsTransition)
  );
  return [
    ...preserved,
    ...(hasMultipartAbort ? [] : [DEFAULT_MULTIPART_ABORT_RULE]),
    ...BACI_R2_PREVIEW_LIFECYCLE_RULES,
  ];
}
