const UTC = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(?:\+00:00|Z)$/;

function utcMicroseconds(value: string): bigint | null {
  const match = UTC.exec(value);
  const seconds = match?.[1];
  if (!seconds || seconds.startsWith('0000')) return null;
  const milliseconds = Date.parse(`${seconds}Z`);
  if (
    !Number.isFinite(milliseconds) ||
    new Date(milliseconds).toISOString().slice(0, 19) !== seconds
  )
    return null;
  return BigInt(milliseconds) * 1000n + BigInt((match[2] ?? '').padEnd(6, '0'));
}

/** Compare canonical UTC instants without dropping PostgreSQL microseconds. */
export function compareJumiaPreflightUtcExpiry(
  left: string,
  right: string
): number {
  const a = utcMicroseconds(left);
  const b = utcMicroseconds(right);
  if (a === null || b === null) return Number.NaN;
  return a === b ? 0 : a < b ? -1 : 1;
}
