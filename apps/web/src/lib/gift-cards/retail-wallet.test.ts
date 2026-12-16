import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { petrockRetailProducts } from './petrock-retail-products';
import {
  confirmRetailWalletQuote,
  isRetailWalletEnabled,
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
    expect(deps.confirm).toHaveBeenCalledExactlyOnceWith(proof, true);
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

it('opens checkout only for explicitly selected catalog products', () => {
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW', 'true');
  vi.stubEnv('OGABASSEY_GIFT_CARD_WALLET_CHECKOUT', 'true');
  vi.stubEnv('OGABASSEY_GIFT_CARD_WALLET_PRODUCTS', '2844, 4009');
  vi.stubEnv(
    'GIFT_CARD_WEBHOOK_DATABASE_URL',
    'postgresql://db.example.test/postgres'
  );
  vi.stubEnv('GIFT_CARD_WEBHOOK_DATABASE_CA', '-----BEGIN CERTIFICATE-----');
  vi.stubEnv('PETROCK_API_BASE_URL', 'https://api.petrock.biz');
  vi.stubEnv('PETROCK_API_TOKEN', 'fixture-token');
  vi.stubEnv('GIFT_CARD_EVIDENCE_KEY_HEX', 'a'.repeat(64));
  vi.stubEnv('GIFT_CARD_PETROCK_CALLBACK_TOKEN', 'b'.repeat(64));
  vi.stubEnv('ZEPTOMAIL_TOKEN', 'fixture-token');

  expect(isRetailWalletEnabled('2844')).toBe(true);
  expect(isRetailWalletEnabled('3633')).toBe(false);
  expect(isRetailWalletEnabled('4009')).toBe(false);
  vi.stubEnv('OGABASSEY_GIFT_CARD_WALLET_PRODUCTS', '');
  expect(isRetailWalletEnabled('2844')).toBe(false);
});
