import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { petrockRetailProducts } from './petrock-retail-products';
import {
  confirmRetailWalletQuote,
  issueRetailWalletQuote,
} from './retail-wallet';

const deps = vi.hoisted(() => ({
  confirm: vi.fn(),
  issue: vi.fn(),
  verify: vi.fn(),
  offer: vi.fn(),
  readOrder: vi.fn(),
}));
vi.mock('./authenticated-wallet', () => ({
  issueAuthenticatedGiftCardQuote: deps.issue,
  verifyRetailWalletQuote: deps.verify,
  confirmAuthenticatedGiftCardQuote: deps.confirm,
}));
vi.mock('./pilot-petrock-offer', () => ({
  readRetailPetrockOffer: deps.offer,
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ rpc: () => ({ maybeSingle: deps.readOrder }) }),
}));

const proof = { payload: 'synthetic-proof', signature: 'fixture' };
const userId = '10000000-0000-4000-8000-000000000001';
const id = '50000000-0000-4000-8000-000000000001';
const token = JSON.stringify(proof);
const totalKobo = 700000;

beforeEach(() => {
  vi.stubEnv(
    'OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS',
    JSON.stringify(
      Object.fromEntries(
        petrockRetailProducts.map(({ id: cardId }) => [cardId, 500])
      )
    )
  );
  deps.offer.mockResolvedValue(true);
  deps.readOrder.mockResolvedValue({ data: null });
  deps.issue.mockResolvedValue({
    totalKobo,
    expiresAt: Date.now() + 45_000,
    proof,
  });
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

describe('retail gift card wallet', () => {
  it.each(
    petrockRetailProducts
  )('quotes $brand $denomination before any debit', async ({
    id: productId,
  }) => {
    await expect(issueRetailWalletQuote(productId)).resolves.toEqual({
      totalKobo,
      expiresAt: expect.any(Number),
      token,
    });
    expect(deps.offer).toHaveBeenCalledExactlyOnceWith(productId, 500);
    expect(deps.issue).toHaveBeenCalledExactlyOnceWith(
      { cardId: productId },
      undefined,
      true
    );
    expect(deps.confirm).not.toHaveBeenCalled();
  });

  it('confirms the original idempotent quote after a fresh matching price check', async () => {
    const productId = '3007';
    deps.verify.mockReturnValue({
      id,
      cardId: productId,
      userId,
      totalKobo,
      supplierUsdCents: 500,
      expiresAt: Date.now() + 45000,
      proof,
    });
    deps.issue.mockResolvedValue({
      totalKobo,
      expiresAt: Date.now() + 45_000,
      proof: { payload: 'different-quote' },
    });
    deps.confirm.mockResolvedValue({ order_id: id, order_status: 'paid' });
    await expect(
      confirmRetailWalletQuote({ token, productId, userId })
    ).resolves.toEqual({ order_id: id, order_status: 'paid' });
    expect(deps.confirm).toHaveBeenCalledExactlyOnceWith(proof);
  });

  it('rejects a price change without confirming or placing a new order', async () => {
    const productId = '3007';
    deps.verify.mockReturnValue({
      id,
      cardId: productId,
      userId,
      totalKobo: totalKobo - 100,
      supplierUsdCents: 500,
      expiresAt: Date.now() + 45000,
      proof,
    });
    await expect(
      confirmRetailWalletQuote({ token, productId, userId })
    ).rejects.toThrow('Price changed');
    expect(deps.confirm).not.toHaveBeenCalled();
  });

  it('rejects a quote belonging to somebody else without making supplier reads', async () => {
    deps.verify.mockReturnValue({ cardId: '3007', userId: 'another-user' });
    await expect(
      confirmRetailWalletQuote({ token, productId: '3007', userId })
    ).rejects.toThrow('fresh price');
    expect(deps.offer).not.toHaveBeenCalled();
  });

  it('recovers an existing owned order without requoting or debiting it', async () => {
    const productId = '3007';
    deps.verify.mockReturnValue({
      id,
      cardId: productId,
      userId,
      expiresAt: Date.now() + 45000,
      proof,
    });
    deps.readOrder.mockResolvedValue({ data: { status: 'processing' } });
    await expect(
      confirmRetailWalletQuote({ token, productId, userId })
    ).resolves.toEqual({ order_id: id, order_status: 'processing' });
    expect(deps.issue).not.toHaveBeenCalled();
    expect(deps.confirm).not.toHaveBeenCalled();
  });
});
