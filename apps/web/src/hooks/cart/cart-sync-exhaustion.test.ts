import { expect, it } from 'vitest';
import { deriveSyncStatus } from './shared-cart-display';
import { MAX_AUTO_RETRIES } from './shared-cart-hook-support';
import { initialSharedCartState } from './shared-cart-state';

it('stops reporting a retry once the sender requires manual intervention', () => {
  const pending = {
    operationId: 'id',
    state: 'failed' as const,
    intent: { kind: 'clear' as const },
  };
  const status = (attempts: number) =>
    deriveSyncStatus({
      ...initialSharedCartState,
      queue: [{ ...pending, attempts }],
    });
  expect(status(MAX_AUTO_RETRIES - 1)).toBe('retrying');
  expect(status(MAX_AUTO_RETRIES)).toBe('error');
});
