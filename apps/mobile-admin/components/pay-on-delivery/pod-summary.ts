import type {
  PayOnDeliveryManagementState,
  PayOnDeliveryRule,
  PayOnDeliverySelectorItem,
  PayOnDeliverySettingsPatch,
} from '@baci/shared/contracts';

export function buildMobilePodSettingsPatch(
  merchantId: string,
  current: PayOnDeliveryManagementState,
  overrides: Partial<PayOnDeliverySettingsPatch>
): PayOnDeliverySettingsPatch {
  return {
    merchantId,
    expectedSettingsVersion: current.settings.settingsVersion,
    enabled: current.settings.masterEnabled,
    minimumProductSubtotal: current.settings.minimumProductSubtotal,
    maximumProductSubtotal: current.settings.maximumProductSubtotal,
    currency: current.settings.currency,
    ...overrides,
  };
}

export function mergeVisibleBrandTargets(
  brands: PayOnDeliverySelectorItem[],
  rules: PayOnDeliveryRule[]
): PayOnDeliverySelectorItem[] {
  const visible = [...brands];
  for (const rule of rules) {
    if (
      rule.targetType === 'brand' &&
      rule.effect === 'allow' &&
      rule.active &&
      rule.targetId &&
      !visible.some((item) => item.id === rule.targetId)
    ) {
      visible.unshift({
        id: rule.targetId,
        label: rule.targetLabel || 'Brand',
        subtitle: null,
        isActive: rule.isTargetValid,
      });
    }
  }
  return visible;
}

export type PodCatalogMode = 'all' | 'selected';

export interface PodLiveSummary {
  statusLabel: 'On' | 'Off';
  limitsText: string;
  sentence: string;
  needsEligibleProducts: boolean;
}

export function findActiveAllowAllRule(
  rules: PayOnDeliveryRule[]
): PayOnDeliveryRule | null {
  return (
    rules.find(
      (rule) =>
        rule.targetType === 'all' && rule.effect === 'allow' && rule.active
    ) ?? null
  );
}

export function getPodCatalogMode(rules: PayOnDeliveryRule[]): PodCatalogMode {
  return findActiveAllowAllRule(rules) ? 'all' : 'selected';
}

export function findBrandAllowRule(
  rules: PayOnDeliveryRule[],
  brandId: string
): PayOnDeliveryRule | null {
  return (
    rules.find(
      (rule) =>
        rule.targetType === 'brand' &&
        rule.targetId === brandId &&
        rule.effect === 'allow'
    ) ?? null
  );
}

function summarizeProducts(rules: PayOnDeliveryRule[]): string {
  const activeAllowAll = findActiveAllowAllRule(rules);
  const activeExclusions = rules.filter(
    (rule) => rule.active && rule.effect === 'deny' && rule.targetType !== 'all'
  );
  if (activeAllowAll) {
    if (activeExclusions.length === 0) return 'All products';
    return activeExclusions.length === 1
      ? `All products except ${activeExclusions[0].targetLabel || '1 item'}`
      : `All products (${activeExclusions.length} exclusions)`;
  }
  const activeAllows = rules.filter(
    (rule) =>
      rule.active && rule.effect === 'allow' && rule.targetType !== 'all'
  );
  if (activeAllows.length === 0) return 'No products selected';
  const labels = activeAllows
    .map((rule) => rule.targetLabel)
    .filter((label): label is string => Boolean(label));
  if (labels.length <= 2) {
    return labels.join(', ') || `${activeAllows.length} selected`;
  }
  return `${labels.slice(0, 2).join(', ')} +${labels.length - 2} more`;
}

function summarizeLocations(state: PayOnDeliveryManagementState): string {
  if (state.settings.locationMode === 'all') return 'Everywhere';
  const labels = (state.locations ?? [])
    .map((loc) => loc.label)
    .filter(Boolean);
  if (labels.length === 0) return 'No areas selected';
  if (labels.length <= 2) return labels.join(', ');
  return `${labels.slice(0, 2).join(', ')} +${labels.length - 2} more`;
}

function summarizeLimits(state: PayOnDeliveryManagementState): string {
  const { minimumProductSubtotal, maximumProductSubtotal, currency } =
    state.settings;
  if (minimumProductSubtotal && maximumProductSubtotal) {
    return `${currency} ${Number(minimumProductSubtotal).toLocaleString()}–${Number(maximumProductSubtotal).toLocaleString()}`;
  }
  if (minimumProductSubtotal) {
    return `Min ${currency} ${Number(minimumProductSubtotal).toLocaleString()}`;
  }
  if (maximumProductSubtotal) {
    return `Max ${currency} ${Number(maximumProductSubtotal).toLocaleString()}`;
  }
  return 'No order limit';
}

export function formatPodLiveSummary(
  state: PayOnDeliveryManagementState
): PodLiveSummary {
  const statusLabel = state.settings.masterEnabled ? 'On' : 'Off';
  const limitsText = summarizeLimits(state);
  const needsEligibleProducts =
    state.settings.masterEnabled && state.settings.activeAllowRuleCount === 0;

  if (!state.settings.masterEnabled) {
    return {
      statusLabel,
      limitsText,
      sentence: 'Turned off — customers pay online at checkout.',
      needsEligibleProducts: false,
    };
  }
  if (needsEligibleProducts) {
    return {
      statusLabel,
      limitsText,
      sentence:
        'Turned on, but no products are eligible yet. Tap a brand below or allow all products.',
      needsEligibleProducts: true,
    };
  }
  return {
    statusLabel,
    limitsText,
    sentence: `Active for ${summarizeProducts(state.rules)} · ${summarizeLocations(state)} · ${limitsText}`,
    needsEligibleProducts: false,
  };
}
