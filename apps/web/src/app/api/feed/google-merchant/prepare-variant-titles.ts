type Attributes = Record<string, string | number>;

// Compare normalized sibling values once, before each title consumes its budget.
export function prepareVariantTitles<T>(
  variants: readonly T[],
  attributesFor: (variant: T) => Attributes
) {
  const attributes = variants.map(attributesFor);
  function varies(key: string) {
    const values = new Set<string>();
    for (const item of attributes) {
      const value = item[key];
      if (typeof value === 'string' && value.trim()) {
        values.add(value.trim().toLowerCase());
        if (values.size > 1) return true;
      }
    }
    return false;
  }
  return {
    attributes,
    options: { display: varies('display'), warranty: varies('warranty') },
  };
}
