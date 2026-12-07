/** Runs a deferred non-critical async analytics task without blocking payment dispatch. */
export async function runDeferredAnalytics(
  task: () => Promise<void>,
  label: string
): Promise<void> {
  try {
    await task();
  } catch (error) {
    console.error(`Failed to load ${label} analytics chunk:`, error);
  }
}
