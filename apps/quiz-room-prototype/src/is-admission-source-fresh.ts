const SOURCE_CLOCK_SKEW_MS = 5_000;

export function isAdmissionSourceFresh(
  confirmedAtMs: number | undefined,
  nowMs: number,
  maxAgeMs: number
): boolean {
  if (
    typeof confirmedAtMs !== 'number' ||
    !Number.isSafeInteger(confirmedAtMs) ||
    confirmedAtMs <= 0
  )
    return false;
  const ageMs = nowMs - confirmedAtMs;
  return ageMs >= -SOURCE_CLOCK_SKEW_MS && ageMs <= maxAgeMs;
}
