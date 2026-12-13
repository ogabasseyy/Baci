import { expect, it, vi } from 'vitest';
import { runPilotWalletAction } from './pilot-wallet-action';

const {
  confirmAuthenticatedGiftCardQuote,
  getGiftCardPilotConfig,
  getUser,
  getGiftCardQuote,
  readPilotPetrockOffer,
} = vi.hoisted(() => ({
  confirmAuthenticatedGiftCardQuote: vi.fn(),
  getGiftCardPilotConfig: vi.fn(),
  getUser: vi.fn(),
  getGiftCardQuote: vi.fn(),
  readPilotPetrockOffer: vi.fn(),
}));
vi.mock('@/lib/gift-cards/authenticated-wallet', () => ({
  confirmAuthenticatedGiftCardQuote,
  issueAuthenticatedGiftCardQuote: vi.fn(),
}));
vi.mock('@/lib/gift-cards/pilot-wallet-config', () => ({
  getGiftCardPilotConfig,
}));
vi.mock('@/lib/gift-cards/pilot-wallet-review-config', () => ({
  getGiftCardPilotReviewConfig: () => ({
    userId: 'fixture-user',
    productId: '2844',
    usdCents: 1027,
    markup: 1000,
    rateKey: 'fixture-key',
  }),
}));
vi.mock('@/lib/gift-cards/pilot-petrock-offer', () => ({
  readPilotPetrockOffer,
}));
vi.mock('@/lib/gift-cards/quote', () => ({ getGiftCardQuote }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser } }),
}));

it('rejects an unconfirmed region before wallet confirmation', async () => {
  getGiftCardPilotConfig.mockReturnValueOnce({
    userId: 'fixture-user',
    productId: '2844',
    denomination: 10,
    orderId: 'fixture-order',
    approvedKobo: 1655000,
    presentationKey: 'fixture-key',
  });
  const form = new FormData();
  form.set('intent', 'confirm');
  form.set('productId', '2844');

  await expect(
    runPilotWalletAction({ status: 'idle' }, form)
  ).resolves.toMatchObject({
    status: 'error',
    message: expect.stringContaining('United States'),
  });
  expect(confirmAuthenticatedGiftCardQuote).not.toHaveBeenCalled();
});

it('reviews a fresh wallet price without authorizing payment when the pilot has no approved amount', async () => {
  getUser.mockResolvedValue({
    data: { user: { id: 'fixture-user' } },
    error: null,
  });
  readPilotPetrockOffer.mockResolvedValue(true);
  getGiftCardQuote.mockResolvedValue(1742258);

  const form = new FormData();
  form.set('intent', 'review');
  form.set('productId', '2844');

  expect(await runPilotWalletAction({ status: 'idle' }, form)).toEqual({
    status: 'review',
    totalKobo: 1742258,
  });
  expect(getGiftCardQuote).toHaveBeenCalledWith(1027, 1000, 'fixture-key');

  form.set('intent', 'confirm');
  form.set('region', 'US');
  expect(await runPilotWalletAction({ status: 'idle' }, form)).toMatchObject({
    status: 'error',
  });
  expect(confirmAuthenticatedGiftCardQuote).not.toHaveBeenCalled();
});

it.each([
  { data: { user: { id: 'different-user' } }, error: null },
  { data: { user: null }, error: new Error('auth unavailable') },
])('rejects a wallet review outside the configured session', async (auth) => {
  readPilotPetrockOffer.mockClear();
  getGiftCardQuote.mockClear();
  getUser.mockResolvedValueOnce(auth);

  const form = new FormData();
  form.set('intent', 'review');
  form.set('productId', '2844');

  expect(await runPilotWalletAction({ status: 'idle' }, form)).toMatchObject({
    status: 'error',
  });
  expect(readPilotPetrockOffer).not.toHaveBeenCalled();
  expect(getGiftCardQuote).not.toHaveBeenCalled();
});
