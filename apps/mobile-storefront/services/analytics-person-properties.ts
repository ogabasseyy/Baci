import {
  type AnalyticsProperties,
  sanitizeAnalyticsProperties,
} from './analytics-privacy';

function hasFilteredValue(value: unknown): boolean {
  if (value === '[Filtered]') return true;
  if (typeof value === 'string') return value.includes('[Filtered]');
  if (Array.isArray(value)) return value.some(hasFilteredValue);
  if (value && typeof value === 'object') {
    return Object.values(value).some(hasFilteredValue);
  }
  return false;
}

export function sanitizeAnalyticsPersonProperties(
  properties: Record<string, unknown> | undefined
): AnalyticsProperties {
  const sanitized = sanitizeAnalyticsProperties(properties) ?? {};
  return Object.entries(sanitized).reduce<AnalyticsProperties>(
    (filteredProperties, [key, value]) => {
      if (!hasFilteredValue(value)) filteredProperties[key] = value;
      return filteredProperties;
    },
    {}
  );
}
