import { beforeEach, expect, it, vi } from 'vitest';
import { rotateCartCookieEpoch } from './cart-cross-tab-lock';
import {
  MERCHANT_ID,
  product,
  SLUG,
  snapshot,
} from './shared-cart-provisioning.test-support';
import { verifiedCartJournal } from './verified-cart-journal';

const op = crypto.randomUUID();
const sku = crypto.randomUUID();
const scope = { merchantId: MERCHANT_ID, merchantSlug: SLUG };
const intent = {
  kind: 'add' as const,
  quantity: 1,
  product: product({ id: crypto.randomUUID() }),
  tempId: 'tmp',
  options: {
    variantId: sku,
    verifiedVariant: true,
    variantAttributes: { color: 'Yellow' },
  },
};
const journal = verifiedCartJournal(scope);
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});
it('fences recovery to the exact operation, merchant, epoch and cart version', () => {
  journal.start(op, intent, null);
  expect(journal.read()?.variantId).toBe(sku);
  expect(
    verifiedCartJournal({ ...scope, merchantId: crypto.randomUUID() }).read()
  ).toBeNull();
  journal.bind(op, snapshot());
  expect(journal.read()?.binding?.version).toBe(3);
  journal.clear('different');
  expect(journal.read()).not.toBeNull();
  rotateCartCookieEpoch(SLUG);
  expect(journal.read()).toBeNull();
});
it('drops invalid or expired records and ignores unrelated adds', () => {
  journal.start(
    op,
    { ...intent, options: { ...intent.options, quizVoucherToken: 'secret' } },
    null
  );
  expect(sessionStorage.length).toBe(0);
  journal.start(op, intent, null);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600001);
  try {
    expect(journal.read()).toBeNull();
  } finally {
    clock.mockRestore();
  }
});
