export interface ArchiveRetry {
  failures: number;
  retryAtMs: number;
}

interface ArchiveAlarm {
  clock: () => number;
  pending: () => boolean;
  step: () => Promise<void>;
  loadRetry: () => Promise<ArchiveRetry | undefined>;
  saveRetry: (value: ArchiveRetry | undefined) => Promise<void>;
  schedule: (at: number) => Promise<void>;
}

export async function continueArchiveSettlement(
  deps: ArchiveAlarm
): Promise<void> {
  const retry = await deps.loadRetry();
  if (retry && deps.clock() < retry.retryAtMs) {
    await deps.schedule(retry.retryAtMs);
    return;
  }
  let completed = 0;
  try {
    const deadline = deps.clock() + 2000;
    while (completed < 4 && deps.pending() && deps.clock() < deadline) {
      await deps.step();
      completed++;
    }
  } catch {
    const failures = Math.min(10, (completed ? 0 : (retry?.failures ?? 0)) + 1);
    const retryAtMs =
      deps.clock() + Math.min(300_000, 1000 * 2 ** (failures - 1));
    await deps.saveRetry({ failures, retryAtMs });
    await deps.schedule(retryAtMs);
    return;
  }
  if (retry) await deps.saveRetry(undefined);
  if (deps.pending()) await deps.schedule(deps.clock());
}
