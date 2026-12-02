import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { PILOT_PRODUCT_ID } from './get-pilot-gift-card-offer';
import { confirmGiftCardPilot, issueGiftCardPilotQuote } from './pilot-wallet';

const approved = 1655000;
const userId = '10000000-0000-4000-8000-000000000001';
const orderId = '50000000-0000-4000-8000-000000000001';

function setup() {
  const proof = {
    payload: JSON.stringify({
      id: orderId,
      userId,
      cardId: '2844',
      totalKobo: approved,
    }),
    signature: 'test-signature',
  };
  const deps = {
    getUserId: vi.fn().mockResolvedValue(userId),
    readPetrockOffer: vi.fn().mockResolvedValue(true),
    issue: vi.fn().mockResolvedValue({
      totalKobo: approved,
      proof,
      expiresAt: Date.now() + 60_000,
    }),
    confirm: vi
      .fn()
      .mockResolvedValue({ order_id: orderId, order_status: 'paid' }),
  };
  return {
    deps,
    config: {
      userId,
      orderId,
      productId: PILOT_PRODUCT_ID,
      approvedKobo: approved,
      presentationKey: 't'.repeat(48),
    },
    proof,
  };
}

it('uses the one pilot order ID across price refreshes and confirms the unchanged approved total', async () => {
  const { deps, config, proof } = setup();
  const shown = await issueGiftCardPilotQuote(config, deps);
  expect(shown).not.toHaveProperty('proof');
  await confirmGiftCardPilot(shown, config, deps);
  expect(deps.issue.mock.calls).toEqual([
    [{ cardId: '2844' }, orderId],
    [{ cardId: '2844' }, orderId],
  ]);
  expect(deps.confirm).toHaveBeenCalledExactlyOnceWith(proof);
});

it('does not debit when the quote changes at confirmation', async () => {
  const { deps, config } = setup();
  const shown = await issueGiftCardPilotQuote(config, deps);
  deps.issue.mockResolvedValue({ totalKobo: approved + 1 });
  await expect(confirmGiftCardPilot(shown, config, deps)).rejects.toThrow(
    'Price changed'
  );
  expect(deps.confirm).not.toHaveBeenCalled();
});

it('refuses another customer and never calls the wallet or provider', async () => {
  const { deps, config } = setup();
  const shown = await issueGiftCardPilotQuote(config, deps);
  deps.issue.mockClear();
  deps.readPetrockOffer.mockClear();
  deps.getUserId.mockResolvedValue('other-user');
  await expect(confirmGiftCardPilot(shown, config, deps)).rejects.toThrow(
    'unavailable'
  );
  expect(deps.issue).not.toHaveBeenCalled();
  expect(deps.readPetrockOffer).not.toHaveBeenCalled();
  expect(deps.confirm).not.toHaveBeenCalled();
});

it('refuses a fresh quote that is already expired even when the displayed quote is still valid', async () => {
  const { deps, config, proof } = setup();
  const shown = await issueGiftCardPilotQuote(config, deps);
  deps.issue.mockResolvedValue({ totalKobo: approved, proof, expiresAt: 1 });
  await expect(confirmGiftCardPilot(shown, config, deps)).rejects.toThrow(
    'Fresh price expired'
  );
  expect(deps.confirm).not.toHaveBeenCalled();
});

it('invalidates a shown price if the configured approval changes', async () => {
  const { deps, config } = setup();
  const shown = await issueGiftCardPilotQuote(config, deps);
  deps.issue.mockClear();
  await expect(
    confirmGiftCardPilot(shown, { ...config, approvedKobo: approved + 1 }, deps)
  ).rejects.toThrow('Please request a fresh price');
  expect(deps.issue).not.toHaveBeenCalled();
  expect(deps.confirm).not.toHaveBeenCalled();
});

it('requests a fresh price if confirmation fields are malformed', async () => {
  const { deps, config } = setup();
  await expect(
    confirmGiftCardPilot({ expiresAt: Number.NaN, token: null }, config, deps)
  ).rejects.toThrow('Please request a fresh price before confirming.');
  expect(deps.readPetrockOffer).not.toHaveBeenCalled();
  expect(deps.confirm).not.toHaveBeenCalled();
});

it('uses the same product and approved amount in the checkout and worker SQL contract', () => {
  const migration = readFileSync(
    new URL(
      '../../../../../supabase/migrations/20261201104800_retire_legacy_gift_card_pilot_binding.sql',
      import.meta.url
    ),
    'utf8'
  );
  const workerSuite = readFileSync(
    new URL('./petrock-worker.integration.sql', import.meta.url),
    'utf8'
  );
  expect(migration).toContain(`p_product_id = '${PILOT_PRODUCT_ID}'`);
  expect(migration).toContain("p_order_id::text || ':' || p_amount_kobo::text");
  expect(workerSuite).toContain(`'${orderId}:${approved}'`);
  expect(workerSuite).toContain(`v_order_id,'${PILOT_PRODUCT_ID}',${approved}`);
});

it('invalidates a presentation when the configured product changes', async () => {
  const { deps, config } = setup();
  const shown = await issueGiftCardPilotQuote(config, deps);
  await expect(
    confirmGiftCardPilot(shown, { ...config, productId: '3633' }, deps)
  ).rejects.toThrow('Please request a fresh price');
  expect(deps.confirm).not.toHaveBeenCalled();
});
