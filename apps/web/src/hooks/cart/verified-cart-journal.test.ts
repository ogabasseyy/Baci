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
it('binds an add after the terminal cart has been replaced', () => {
  journal.start(op, intent, snapshot({ state: 'expired', lines: [] }));
  expect(journal.read()?.binding).toBeNull();
  const replacement = snapshot({ cartId: crypto.randomUUID(), lines: [] });
  journal.bind(op, replacement);
  expect(journal.read()?.binding?.cartId).toBe(replacement.cartId);
});
it('advances the version only for a definitive conflict on the same empty cart', () => {
  const first = snapshot({ lines: [], version: 1 });
  const fresh = snapshot({ lines: [], version: 3 });
  journal.start(op, intent, first);
  journal.bind(op, fresh);
  expect(journal.read()?.binding?.version).toBe(1);
  journal.conflict(op, first, fresh);
  expect(journal.read()?.binding?.version).toBe(3);
  journal.conflict(op, first, snapshot({ lines: [], version: 4 }));
  expect(journal.read()?.binding?.version).toBe(3);
  journal.conflict(
    op,
    fresh,
    snapshot({ cartId: crypto.randomUUID(), lines: [], version: 5 })
  );
  expect(journal.read()?.binding?.version).not.toBe(5);
});
it('requires unchanged recovery authority at send time', () => {
  const base = snapshot({ lines: [] });
  journal.start(op, intent, base);
  expect(journal.canRecover(op, base)).toBe(true);
  expect(journal.canRecover(op, snapshot({ lines: [], version: 4 }))).toBe(
    false
  );
  expect(journal.canRecover(op, snapshot())).toBe(false);
  rotateCartCookieEpoch(SLUG);
  expect(journal.canRecover(op, base)).toBe(false);
});
