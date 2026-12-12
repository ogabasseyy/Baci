import 'server-only';

/** Anchor before awaiting authority. Monotonic elapsed time spends the budget
 * even after a wall rollback; a newer wall sample may only tighten it. */
export function createJumiaDeadlineClock(): () => number {
  let monotonic = performance.now();
  const wall = Date.now();
  const validWall = (value: number) =>
    Number.isSafeInteger(value) && value >= 0;
  let offset =
    validWall(wall) && Number.isFinite(monotonic) && monotonic >= 0
      ? wall - monotonic
      : Number.POSITIVE_INFINITY;

  return () => {
    const next = performance.now();
    const observed = Date.now();
    if (!validWall(observed) || !Number.isFinite(next) || next < monotonic)
      offset = Number.POSITIVE_INFINITY;
    monotonic = next;
    offset = Math.max(offset, observed - next);
    return Number.isFinite(offset)
      ? Math.max(observed, offset + next)
      : Number.POSITIVE_INFINITY;
  };
}
