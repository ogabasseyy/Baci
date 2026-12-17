/** Same length and wire grammar as the provider credential envelope. */
export function isJumiaCreateBearer(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 8_192 &&
    value.trim() === value &&
    /^[\w.~+/-]+=*$/u.test(value)
  );
}
