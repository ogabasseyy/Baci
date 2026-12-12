import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sendGiftCardRefundEmail } from './refund-email';

const send = vi.hoisted(() => vi.fn());
beforeEach(() => {
  vi.stubEnv('ZEPTOMAIL_TOKEN', 'mock-token');
  vi.stubEnv('ZEPTOMAIL_FROM_DOMAIN', 'example.com');
  send.mockReset();
});
afterEach(() => vi.unstubAllEnvs());
vi.mock('@/lib/zeptomail-transport', () => ({
  ZEPTOMAIL_REQUEST_NOT_SENT_CODE: 'NOT_SENT',
  zeptoMailRequest: send,
}));
const id = '50000000-0000-4000-8000-000000000001';

it('sends one refund confirmation with the wallet credit and private order link', async () => {
  send.mockReset().mockResolvedValue({});
  const store = {
    claimRefundEmail: vi
      .fn()
      .mockResolvedValueOnce({
        recipient: 'buyer@example.com',
        amount_kobo: '75000',
      })
      .mockResolvedValueOnce(undefined),
    finishRefundEmail: vi.fn(),
  };
  await sendGiftCardRefundEmail(id, store);
  await sendGiftCardRefundEmail(id, store);
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith(
    'email',
    expect.objectContaining({
      to: [{ email_address: { address: 'buyer@example.com' } }],
      textbody: expect.stringContaining(
        `₦750.00 was returned to your Ogabassey wallet. View your order: https://ogabassey.com/gift-cards/orders/${id}`
      ),
    }),
    'mock-token'
  );
  expect(store.finishRefundEmail).toHaveBeenCalledWith(id, 'sent');
});

it.each([
  ['NOT_SENT', 'pending'],
  ['OUTCOME_UNKNOWN', 'needs_review'],
])('keeps email outcome %s in state %s', async (code, state) => {
  send
    .mockReset()
    .mockRejectedValue(Object.assign(new Error('secret response'), { code }));
  const store = {
    claimRefundEmail: vi.fn().mockResolvedValue({
      recipient: 'buyer@example.com',
      amount_kobo: '75000',
    }),
    finishRefundEmail: vi.fn(),
  };
  await expect(sendGiftCardRefundEmail(id, store)).rejects.toThrow(
    'dispatch could not be confirmed'
  );
  expect(store.finishRefundEmail).toHaveBeenCalledWith(id, state);
});
