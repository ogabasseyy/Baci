import { expect, it, vi } from 'vitest';
import { ogabasseyVpsCard } from '@/app/api/chat/ogabassey-vps-card';
import {
  historyEvent,
  input,
  samplePhone,
} from '@/app/api/chat/ogabassey-vps-chat.test-support';
import { chatHistoryContent } from '@/components/storefront/ogabassey/components/chat/chat-history-content';
import { resolveFocusedPhone } from './resolve-focused-phone';

vi.mock('@/app/api/chat/ogabassey-vps-card', () => ({
  ogabasseyVpsCard: vi.fn(),
}));
const first = historyEvent.products[0];
const content = chatHistoryContent({
  role: 'model',
  text: 'Choose',
  uiEvents: [historyEvent],
  directChoice: {
    id: first.id,
    slug: 'iphone-11',
    name: first.name,
    variantId: first.selection.variant_id,
  },
});
const budget = { currency: 'NGN', amount: 350000, exclusive: false };
const target = {
  model: 'iphone 11',
  storage: [64],
  colors: ['blue'],
  conditions: [],
  budget,
  unverifiedRequirements: true as const,
};
const prior = {
  version: 1 as const,
  targets: [target],
  budget,
  productIds: [first.id],
};
const signal = new AbortController().signal;
it('uses fresh merchant SKU attributes and keeps shared and per-phone constraints', async () => {
  vi.mocked(ogabasseyVpsCard).mockResolvedValue({
    ...samplePhone,
    selection: first.selection,
    option: {
      attributes: { storage: '256GB', color: 'Yellow' },
      condition: 'used',
    },
  });
  const result = await resolveFocusedPhone(
    input.merchantId,
    content,
    { ...prior, suggestion: { index: 0, gb: 128 } },
    signal
  );
  expect(result).not.toHaveProperty('suggestion');
  expect(result).toMatchObject({
    ...prior,
    targets: [
      { ...target, storage: [256], colors: ['yellow'], conditions: ['used'] },
    ],
  });
  expect(result?.selectedSkus).toEqual([
    { productId: first.id, variantId: first.selection.variant_id },
  ]);
  expect(result).not.toHaveProperty('price');
  expect(ogabasseyVpsCard).toHaveBeenCalledWith(
    input.merchantId,
    expect.objectContaining({ variantId: first.selection.variant_id }),
    'history',
    expect.any(AbortSignal)
  );
});
it('does not claim the old variant if the selected one disappears', async () => {
  vi.mocked(ogabasseyVpsCard).mockResolvedValue(null);
  expect(
    await resolveFocusedPhone(input.merchantId, content, prior, signal)
  ).toBeNull();
});
it('leaves plain messages alone', async () => {
  expect(
    await resolveFocusedPhone(input.merchantId, 'No new card', prior, signal)
  ).toBe(prior);
});

it('verifies a scrollback selection on its own turn without relying on the label', async () => {
  const hint = chatHistoryContent({
    role: 'model',
    text: 'Earlier card',
    directChoice: {
      id: first.id,
      slug: 'iphone-11',
      name: first.name,
      variantId: first.selection.variant_id,
    },
  });
  vi.mocked(ogabasseyVpsCard).mockResolvedValueOnce({
    ...samplePhone,
    selection: first.selection,
    option: {
      attributes: { color: 'Yellow', storage: '256GB' },
      condition: 'used',
    },
  });
  const result = await resolveFocusedPhone(
    input.merchantId,
    hint,
    prior,
    signal
  );
  expect(result).toMatchObject({
    selectedSkus: [
      { productId: first.id, variantId: first.selection.variant_id },
    ],
    budget,
    targets: [{ colors: ['yellow'], storage: [256] }],
  });
  vi.mocked(ogabasseyVpsCard).mockResolvedValueOnce(null);
  expect(
    await resolveFocusedPhone(input.merchantId, hint, prior, signal)
  ).toBeNull();
});
it('accepts a different verified listing for a single active model only', async () => {
  vi.mocked(ogabasseyVpsCard).mockResolvedValue({
    ...samplePhone,
    selection: first.selection,
    option: {
      attributes: { storage: '256GB', color: 'Yellow' },
      condition: 'used',
    },
  });
  const old = { ...prior, productIds: [crypto.randomUUID()] };
  const next = await resolveFocusedPhone(
    input.merchantId,
    content,
    old,
    signal
  );
  expect(next).toMatchObject({
    budget,
    productIds: [first.id],
    selectedSkus: [
      { productId: first.id, variantId: first.selection.variant_id },
    ],
  });
  const pair = {
    ...old,
    targets: [target, target],
    productIds: [...old.productIds, crypto.randomUUID()],
  };
  expect(
    await resolveFocusedPhone(input.merchantId, content, pair, signal)
  ).toBeNull();
});

it.each([
  'unset',
  'changed',
  'same',
])('keeps the price order only for the same verified SKU (%s)', async (mode) => {
  vi.mocked(ogabasseyVpsCard).mockResolvedValue({
    ...samplePhone,
    selection: first.selection,
    option: {
      attributes: { storage: '256GB', color: 'Yellow' },
      condition: 'used',
    },
  });
  const pin = {
    productId: first.id,
    variantId:
      mode === 'same' ? first.selection.variant_id : crypto.randomUUID(),
  };
  const pair = {
    ...prior,
    targets: [target, { ...target, model: 'iphone 12' }],
    productIds: [first.id, crypto.randomUUID()],
    lowerStartingPriceIndex: 0 as const,
    selectedSkus: [mode === 'unset' ? null : pin, null],
  };
  const result = await resolveFocusedPhone(
    input.merchantId,
    content,
    pair,
    signal
  );
  expect(result?.focusedIndex).toBe(0);
  expect(result?.lowerStartingPriceIndex).toBe(mode === 'same' ? 0 : undefined);
});
