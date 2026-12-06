/** Checks a decoded slug before it becomes part of a trusted product link. */
export function isStorefrontProductSlugSegment(value: string): boolean {
  return (
    value !== '.' &&
    !value.includes('..') &&
    /^[\p{L}\p{M}\p{N}_.-]+$/u.test(value)
  );
}

/** Serializes one generated public path segment without double encoding it. */
export function serializeStorefrontProductPathSegment(value: string): string {
  let decodedValue: string;

  try {
    decodedValue = decodeURIComponent(value);
  } catch {
    decodedValue = value;
  }

  return encodeURIComponent(decodedValue.trim());
}
