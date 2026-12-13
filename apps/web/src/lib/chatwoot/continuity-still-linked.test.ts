import { afterEach, expect, it, vi } from 'vitest';
import { stillLinked } from './continuity-still-linked';

const verify = vi.hoisted(() => vi.fn());
vi.mock('./chat-customer-link-token', () => ({
  createChatCustomerLinkVerifier: async () => verify,
}));
afterEach(() => vi.unstubAllEnvs());
it('accepts a refreshed link only for the same customer and subject', async () => {
  vi.stubEnv('EKAETTE_CONTINUITY_PILOTS', undefined);
  const binding = { merchantId: 'shop', accountId: 2, inboxId: 3 };
  const snapshot = {
    id: 1,
    account_id: 2,
    inbox_id: 3,
    status: 'pending',
    custom_attributes: { baci_customer_link: 'signed.token.value' },
  };
  const previous = { customerId: 'customer', subject: 'b'.repeat(64) };
  const current = {
    customerId: previous.customerId,
    continuitySubject: previous.subject,
  };
  verify.mockResolvedValue(current);
  expect(await stillLinked(binding, snapshot, 1, previous)).toBe(true);
  for (const identity of [
    null,
    { ...current, customerId: 'other' },
    { ...current, continuitySubject: 'c'.repeat(64) },
  ]) {
    verify.mockResolvedValue(identity);
    expect(await stillLinked(binding, snapshot, 1, previous)).toBe(false);
  }
});
