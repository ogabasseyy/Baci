/** Checks a decoded slug before it becomes part of a trusted product link. */
export function isStorefrontProductSlugSegment(value: string): boolean {
  return (
    value !== '.' &&
    !value.includes('..') &&
    /^[\p{L}\p{M}\p{N}_.-]+$/u.test(value)
  );
}
