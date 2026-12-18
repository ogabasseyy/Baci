import { expect, it, jest } from '@jest/globals';
import {
  GOAL_WALLET_SETUP_WAIT_MS,
  startSetupBriefly,
} from './start-savings-wallet-setup';

it('starts wallet setup for the saved goal and tolerates a provider failure', async () => {
  const start = jest
    .fn<() => Promise<unknown>>()
    .mockRejectedValue(new Error('provider unavailable'));
  await expect(startSetupBriefly(start, 'qa-goal')).resolves.toBeUndefined();
  expect(start).toHaveBeenCalledWith('qa-goal');
});

it('stops waiting at the deadline without cancelling an in-flight setup', async () => {
  jest.useFakeTimers();
  try {
    const start = jest.fn(() => new Promise(() => undefined));
    const completion = startSetupBriefly(start, 'qa-goal');
    await jest.advanceTimersByTimeAsync(GOAL_WALLET_SETUP_WAIT_MS);
    await expect(completion).resolves.toBeUndefined();
    expect(start).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});
