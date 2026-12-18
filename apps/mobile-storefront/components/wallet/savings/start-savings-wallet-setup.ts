export const GOAL_WALLET_SETUP_WAIT_MS = 8000;

/**
 * Give a quick provider response time to land before showing the plan. The
 * request continues after the wait, and the server claim prevents overlap.
 */
export async function startSetupBriefly(
  start: (goalId: string) => Promise<unknown>,
  goalId: string
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.resolve()
        .then(() => start(goalId))
        .catch(() => undefined),
      new Promise((resolve) => {
        timer = setTimeout(resolve, GOAL_WALLET_SETUP_WAIT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
