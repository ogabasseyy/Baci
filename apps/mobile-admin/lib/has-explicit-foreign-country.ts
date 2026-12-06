export function hasExplicitForeignCountry(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return [record.country, record.countryCode, record.country_code].some(
    (entry) => {
      const normalized =
        typeof entry === 'string' ? entry.trim().toLowerCase() : '';
      return (
        Boolean(normalized) && !['ng', 'nga', 'nigeria'].includes(normalized)
      );
    }
  );
}
