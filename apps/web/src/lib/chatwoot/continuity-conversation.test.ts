import { expect, it } from 'vitest';
import { matchesConversation } from './continuity-conversation';

it('accepts only the pending conversation in the configured inbox and account', () => {
  const binding = { merchantId: 'shop', accountId: 2, inboxId: 3 };
  const snapshot = { id: 1, account_id: 2, inbox_id: 3, status: 'pending' };
  expect(matchesConversation(binding, snapshot, 1)).toBe(true);
  for (const patch of [
    { id: 2 },
    { account_id: 3 },
    { inbox_id: 4 },
    { status: 'open' },
  ]) {
    expect(matchesConversation(binding, { ...snapshot, ...patch }, 1)).toBe(
      false
    );
  }
  expect(matchesConversation(binding, null, 1)).toBe(false);
});
