import { expect, it, vi } from 'vitest';
import { verifiedCartReceipt } from './cart-types';
import { reconcileSharedCartCommand } from './reconcile-shared-cart-command';
import {
  makeProviderCartLine,
  makeProviderProduct,
  makeProviderSnapshot,
} from './storefront-cart-provider.test-support';

vi.mock('./cart-cross-tab-lock', () => ({
  isCartCookieEpochCurrent: () => true,
}));
it.each([
  false,
  true,
])('checks the newest snapshot before confirming a delayed add (retained %s)', async (retained) => {
  const confirm = vi.fn();
  const before = makeProviderSnapshot({ version: 3, lines: [] });
  const line = makeProviderCartLine({
    item: { productId: 'prod-1', variantId: 'yellow' },
    quantity: 1,
  });
  const receipt = makeProviderSnapshot({ version: 4, lines: [line] });
  const latest = makeProviderSnapshot({
    version: 5,
    lines: retained ? [line] : [],
  });
  const context = {
    dispatch: vi.fn(),
    finishImportOp: vi.fn(),
    generationRef: { current: 1 },
    hydrateMissing: vi.fn(),
    merchantSlug: 'ogabassey',
    stateRef: { current: { confirmed: latest } } as Parameters<
      typeof reconcileSharedCartCommand
    >[0]['stateRef'],
  };
  await reconcileSharedCartCommand(
    context,
    1,
    'epoch',
    {
      attempts: 0,
      operationId: 'chat-add',
      state: 'sending',
      intent: {
        kind: 'add',
        product: makeProviderProduct(),
        quantity: 1,
        tempId: 'temp',
        options: { variantId: 'yellow', [verifiedCartReceipt]: confirm },
      },
    },
    before,
    receipt
  );
  expect(confirm).toHaveBeenCalledTimes(retained ? 1 : 0);
});
