import { expect, it, vi } from 'vitest';
import { sendGiftCardProcessingEmail } from './processing-email';

const send = vi.hoisted(() => vi.fn());
vi.mock('@/env', () => ({
  getZeptoMailFromDomain: () => 'example.test',
  getZeptoMailToken: () => 'fake-token',
}));
vi.mock('@/lib/zeptomail-transport', () => ({ zeptoMailRequest: send }));

it('sends one update for an eligible reminder under overlapping checks', async () => {
  const id = '50000000-0000-4000-8000-000000000001';
  const store = {
    claimProcessingEmail: vi
      .fn()
      .mockResolvedValueOnce({
        recipient: 'buyer@example.test',
        reminder_at: new Date('2026-12-12T02:17:42Z'),
        needs_attention: false,
      })
      .mockResolvedValue(undefined),
  };
  await Promise.all([
    sendGiftCardProcessingEmail(id, store),
    sendGiftCardProcessingEmail(id, store),
  ]);
  expect(send).toHaveBeenCalledExactlyOnceWith(
    'email',
    expect.objectContaining({
      subject: 'Your Ogabassey gift card is still processing',
      textbody: expect.stringContaining(`/gift-cards/orders/${id}`),
    }),
    'fake-token'
  );
});
