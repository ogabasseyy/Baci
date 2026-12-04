import type {
  PayOnDeliveryManagementState,
  PayOnDeliveryRule,
} from '@baci/shared/contracts';

export type PodCatalogMode = 'all' | 'selected';

export interface PodLiveSummary {
  statusLabel: 'On' | 'Off';
  productsText: string;
  locationsText: string;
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
  const isBrand = (rule: PayOnDeliveryRule) =>
    rule.targetType === 'brand' && rule.targetId === brandId;
  return (
    rules.find((rule) => isBrand(rule) && rule.active) ??
    rules.find((rule) => isBrand(rule) && rule.effect === 'allow') ??
    null
  );
}

export function getExceptionAndCustomRules(
  rules: PayOnDeliveryRule[]
): PayOnDeliveryRule[] {
  return rules.filter((rule) => {
    if (rule.effect === 'deny') return true;
    if (rule.targetType === 'product' || rule.targetType === 'category') {
      return true;
    }
    if (rule.minimumProductSubtotal || rule.maximumProductSubtotal) return true;
    if (!rule.isTargetValid) return true;
    return false;
  });
}

export function formatAllProductsBanner(rules: PayOnDeliveryRule[]): string {
  const activeExclusions = rules.filter(
    (rule) =>
      rule.active &&
      rule.effect === 'deny' &&
      rule.targetType !== 'all' &&
      rule.isTargetValid
  );
  if (activeExclusions.length === 0) {
    return 'All products in your catalog qualify for Pay on Delivery.';
  }
  if (activeExclusions.length === 1) {
    return `All products qualify for Pay on Delivery except ${activeExclusions[0].targetLabel || '1 excluded item'}.`;
  }
  return `All products qualify for Pay on Delivery except ${activeExclusions.length} exclusions.`;
}

function summarizeProducts(rules: PayOnDeliveryRule[]): string {
  const activeAllowAll = findActiveAllowAllRule(rules);
  const activeExclusions = rules.filter(
    (rule) =>
      rule.active &&
      rule.effect === 'deny' &&
      rule.targetType !== 'all' &&
      rule.isTargetValid
  );

  if (activeAllowAll) {
    if (activeExclusions.length === 0) return 'All products';
    return activeExclusions.length === 1
      ? `All products except ${activeExclusions[0].targetLabel || '1 item'}`
      : `All products (${activeExclusions.length} exclusions)`;
  }

  const validActiveAllows = rules.filter(
    (rule) =>
      rule.active &&
      rule.effect === 'allow' &&
      rule.targetType !== 'all' &&
      rule.isTargetValid
  );
  if (validActiveAllows.length === 0) return 'No products selected';

  const labels = validActiveAllows
    .map((rule) => rule.targetLabel)
    .filter((label): label is string => Boolean(label));
  if (labels.length <= 2) {
    return labels.join(', ') || `${validActiveAllows.length} selected`;
  }
  return `${labels.slice(0, 2).join(', ')} +${labels.length - 2} more`;
}

function summarizeLocations(state: PayOnDeliveryManagementState): string {
  if (state.settings.locationMode === 'all') return 'Everywhere';
  const activeLocations = (state.locations ?? []).filter((loc) => loc.isActive);
  if (activeLocations.length === 0) return 'No areas selected';
  const labels = activeLocations.map((loc) => loc.label).filter(Boolean);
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
  const hasRuleBounds = state.rules.some(
    (rule) =>
      rule.active &&
      rule.effect === 'allow' &&
      (rule.targetType === 'all' || rule.isTargetValid) &&
      Boolean(rule.minimumProductSubtotal || rule.maximumProductSubtotal)
  );
  return hasRuleBounds ? 'Rule-specific limits' : 'No order limit';
}

export function formatPodLiveSummary(
  state: PayOnDeliveryManagementState
): PodLiveSummary {
  const statusLabel = state.settings.masterEnabled ? 'On' : 'Off';
  const productsText = summarizeProducts(state.rules);
  const locationsText = summarizeLocations(state);
  const limitsText = summarizeLimits(state);
  const hasValidEligibleProducts = state.rules.some(
    (rule) =>
      rule.active &&
      rule.effect === 'allow' &&
      (rule.targetType === 'all' || rule.isTargetValid)
  );
  const needsEligibleProducts =
    state.settings.masterEnabled && !hasValidEligibleProducts;

  if (!state.settings.masterEnabled) {
    return {
      statusLabel,
      productsText,
      locationsText,
      limitsText,
      sentence: 'Turned off — customers pay online at checkout.',
      needsEligibleProducts: false,
    };
  }

  if (needsEligibleProducts) {
    return {
      statusLabel,
      productsText,
      locationsText,
      limitsText,
      sentence:
        'Turned on, but no products are eligible yet. Pick brands below or allow all products.',
      needsEligibleProducts: true,
    };
  }

  return {
    statusLabel,
    productsText,
    locationsText,
    limitsText,
    sentence: `Active for ${productsText} · ${locationsText} · ${limitsText}`,
    needsEligibleProducts: false,
  };
}
