import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sendGiftCardVoucherEmail } from './voucher-email';
import { readGiftCardVoucher, sealGiftCardReplay } from './voucher-evidence';

const send = vi.hoisted(() => vi.fn());
beforeEach(() => {
  vi.stubEnv('ZEPTOMAIL_TOKEN', 'fake-token');
  vi.stubEnv('ZEPTOMAIL_FROM_DOMAIN', 'example.test');
  send.mockReset();
});
afterEach(() => vi.unstubAllEnvs());
vi.mock('@/lib/zeptomail-transport', () => ({
  zeptoMailRequest: send,
  ZEPTOMAIL_REQUEST_NOT_SENT_CODE: 'not-sent',
}));

const id = '50000000-0000-4000-8000-000000000001';
const key = 'a'.repeat(64);
const code = 'FAKE0CODE123';
const replay = `${code}\n SN`;

it('emails the verified code once across overlapping and repeated checks', async () => {
  const store = {
    claimVoucherEmail: vi
      .fn()
      .mockResolvedValueOnce({
        recipient: 'buyer@example.test',
        sealed_replay: sealGiftCardReplay(replay, id, key),
      })
      .mockResolvedValue(undefined),
    finishVoucherEmail: vi.fn(),
  };

  await Promise.all([
    sendGiftCardVoucherEmail(id, store, key),
    sendGiftCardVoucherEmail(id, store, key),
  ]);
  await sendGiftCardVoucherEmail(id, store, key);

  expect(send).toHaveBeenCalledExactlyOnceWith(
    'email',
    expect.objectContaining({
      to: [{ email_address: { address: 'buyer@example.test' } }],
      textbody: expect.stringContaining(code),
      client_reference: `gift-card-voucher:${id}`,
    }),
    'fake-token'
  );
  expect(store.finishVoucherEmail).toHaveBeenCalledExactlyOnceWith(id, 'sent');
});

it('withholds unknown formats and evidence bound to a different order', async () => {
  const sealed = sealGiftCardReplay(replay, 'different-order', key);
  expect(readGiftCardVoucher(sealed, id, key)).toBeUndefined();
  const store = {
    claimVoucherEmail: vi.fn().mockResolvedValue({
      recipient: 'buyer@example.test',
      sealed_replay: sealGiftCardReplay(code, id, key),
    }),
    finishVoucherEmail: vi.fn(),
  };

  await sendGiftCardVoucherEmail(id, store, key);

  expect(send).not.toHaveBeenCalled();
  expect(store.finishVoucherEmail).toHaveBeenCalledWith(id, 'needs_review');
});

it.each([
  ['not-sent', 'pending'],
  ['unknown-delivery', 'needs_review'],
])('handles a %s error safely', async (errorCode, state) => {
  send.mockRejectedValue(Object.assign(new Error(code), { code: errorCode }));
  const store = {
    claimVoucherEmail: vi.fn().mockResolvedValue({
      recipient: 'buyer@example.test',
      sealed_replay: sealGiftCardReplay(replay, id, key),
    }),
    finishVoucherEmail: vi.fn(),
  };

  await expect(sendGiftCardVoucherEmail(id, store, key)).rejects.toThrow(
    /^Voucher email dispatch could not be confirmed$/
  );
  expect(store.finishVoucherEmail).toHaveBeenCalledWith(id, state);
});
