export async function settleBuildFailure(
  error: unknown,
  pilot: boolean,
  yieldBusy: (() => Promise<void>) | undefined,
  fail: () => Promise<void>
): Promise<never> {
  if (pilot && error instanceof Error && error.message === 'RUNNER_BUSY') {
    if (!yieldBusy) throw Error('BUILD_FAILED');
    await yieldBusy();
    throw Error('BUILD_BUSY');
  }
  await fail();
  throw error;
}
