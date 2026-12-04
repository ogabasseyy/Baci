export function matchesQuizRpcError(
  error: unknown,
  code: string,
  message: string
): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === code &&
    'message' in error &&
    error.message === message
  );
}
