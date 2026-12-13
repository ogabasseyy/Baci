/**
 * Extracts a normalized AdMob error code from an unknown native ad load error,
 * falling back to `'unknown'` when no non-empty string code is present.
 */
export function getAdErrorCode(error: unknown): string {
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    typeof error.code === 'string' &&
    error.code.trim().length > 0
  ) {
    return error.code;
  }
  return 'unknown';
}
