import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { toCartSelection } from '@/components/storefront/ogabassey/components/chat/direct-cart-selection';
import {
  id,
  yellow,
} from '@/components/storefront/ogabassey/components/chat/direct-product-card.test-support';
import { rotateCartCookieEpoch } from './cart-cross-tab-lock';
import { getStorefrontCartStorageKey } from './cart-storage';
import {
  bootstrapSharedCart,
  createSharedCart,
  fetchSharedCartProducts,
  fetchSharedCartSnapshot,
  sendSharedCartCommand,
} from './shared-cart-client';
import {
  cartLine,
  MERCHANT_ID,
  product,
  resetCartSessionHintForTests,
  SLUG,
  snapshot,
} from './shared-cart-provisioning.test-support';
import { useSharedCart } from './use-shared-cart';

const load = vi.hoisted(() => vi.fn());
vi.mock(
  '@/components/storefront/ogabassey/components/chat/read-direct-options',
  () => ({ readDirectOptions: load })
);
vi.mock('./shared-cart-client', () => ({
  bootstrapSharedCart: vi.fn(),
  createSharedCart: vi.fn(),
  fetchSharedCartProducts: vi.fn(),
  fetchSharedCartSnapshot: vi.fn(),
  sendSharedCartCommand: vi.fn(),
}));
const empty = snapshot({ lines: [], version: 1 });
const ready = {
  ok: true as const,
  snapshot: empty,
  warnings: [],
  replayed: false,
};
const add = vi.mocked(sendSharedCartCommand);
const read = vi.mocked(fetchSharedCartSnapshot);
const open = () =>
  renderHook(() =>
    useSharedCart({
      merchantSlug: SLUG,
      merchantId: MERCHANT_ID,
      sessionGeneration: 1,
    })
  );
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  resetCartSessionHintForTests();
  load.mockResolvedValue([yellow]);
  vi.mocked(fetchSharedCartProducts).mockResolvedValue(new Map());
  read.mockResolvedValue(ready);
  vi.mocked(bootstrapSharedCart).mockResolvedValue({ ok: true });
  vi.mocked(createSharedCart).mockResolvedValue(ready);
  add.mockReturnValue(new Promise(() => {}));
});
afterEach(() => {
  sessionStorage.clear();
  resetCartSessionHintForTests();
});
async function interrupt(phase: 'create' | 'add') {
  if (phase === 'create')
    vi.mocked(createSharedCart).mockReturnValueOnce(new Promise(() => {}));
  const view = open();
  await waitFor(() => expect(view.result.current.isHydrated).toBe(true));
  act(() => {
    view.result.current.addToCart(
      product({
        id,
        slug: 'iphone-11',
        price: yellow.price,
        image: yellow.image,
      }),
      1,
      toCartSelection({
        ...yellow,
        availability: 'in_stock',
        condition: 'used',
      })
    );
  });
  await waitFor(() =>
    expect(phase === 'add' ? add : createSharedCart).toHaveBeenCalled()
  );
  view.unmount();
}
it('recovers a first SKU on reload before creation returns', async () => {
  await interrupt('create');
  open();
  await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
  expect(add.mock.calls[0][0].command).toMatchObject({
    type: 'add',
    item: { productId: id, variantId: yellow.id },
    quantity: 1,
  });
});
it('reuses the exact operation after interruption while adding', async () => {
  await interrupt('add');
  open();
  await waitFor(() => expect(add).toHaveBeenCalledTimes(2));
  expect(add.mock.calls[1][0]).toEqual(add.mock.calls[0][0]);
});
it.each([
  'confirmed',
  'rotated',
  'price',
  'image',
  'unavailable',
  'different cart',
])('does not replay after %s', async (reason) => {
  await interrupt('add');
  if (reason === 'confirmed')
    read.mockResolvedValue({
      ...ready,
      snapshot: snapshot({ lines: [cartLine()], version: 2 }),
    });
  if (reason === 'rotated') rotateCartCookieEpoch(SLUG);
  if (reason === 'price') load.mockResolvedValue([{ ...yellow, price: 1 }]);
  if (reason === 'image') load.mockResolvedValue([{ ...yellow, image: 'red' }]);
  if (reason === 'unavailable') load.mockResolvedValue([]);
  if (reason === 'different cart')
    read.mockResolvedValue({
      ...ready,
      snapshot: { ...empty, cartId: crypto.randomUUID() },
    });
  const view = open();
  await waitFor(() => expect(view.result.current.isHydrated).toBe(true));
  if (['price', 'image', 'unavailable'].includes(reason))
    await waitFor(() => expect(load).toHaveBeenCalled());
  expect(add).toHaveBeenCalledTimes(1);
});
it('refreshes an empty sibling tab after confirmed storage appears', async () => {
  const view = open();
  await waitFor(() => expect(view.result.current.isHydrated).toBe(true));
  expect(read).not.toHaveBeenCalled();
  act(() => {
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: getStorefrontCartStorageKey(SLUG),
        newValue: '[{}]',
      })
    );
  });
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
});
it.each([
  'unauthorized',
  'not_found',
] as const)('does not report an empty hydrated cart during a %s recovery', async (code) => {
  await interrupt('create');
  let finish!: (r: Awaited<ReturnType<typeof fetchSharedCartSnapshot>>) => void;
  read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const view = open();
  await waitFor(() => expect(read).toHaveBeenCalled());
  expect(view.result.current.isHydrated).toBe(false);
  await act(async () => {
    finish({ ok: false, code, snapshot: null, retryable: false });
  });
  await waitFor(() => expect(add).toHaveBeenCalledOnce());
  expect(view.result.current.cartCount).toBe(1);
});
it.each([
  'remove',
  'clear',
])('does not revive a pending add after %s and reload', async (action) => {
  const view = open();
  await waitFor(() => expect(view.result.current.isHydrated).toBe(true));
  act(() => {
    view.result.current.addToCart(
      product({
        id,
        slug: 'iphone-11',
        price: yellow.price,
        image: yellow.image,
      }),
      1,
      toCartSelection({
        ...yellow,
        availability: 'in_stock',
        condition: 'used',
      })
    );
  });
  await waitFor(() => expect(add).toHaveBeenCalledOnce());
  act(() => {
    if (action === 'remove') view.result.current.removeFromCart(id, yellow.id);
    else view.result.current.clearCart();
  });
  expect(view.result.current.cartCount).toBe(0);
  view.unmount();
  const reload = open();
  await waitFor(() => expect(reload.result.current.isHydrated).toBe(true));
  expect(load).not.toHaveBeenCalled();
  expect(add).toHaveBeenCalledOnce();
});
it('does not rebase unattended recovery over a newer cart after a conflict', async () => {
  await interrupt('add');
  add.mockResolvedValueOnce({
    ok: false,
    code: 'version_conflict',
    retryable: false,
    snapshot: snapshot({ version: 3, lines: [cartLine()] }),
  });
  const view = open();
  await waitFor(() => expect(view.result.current.version).toBe(3));
  expect(add).toHaveBeenCalledTimes(2);
  expect(view.result.current.cartCount).toBe(1);
});
it('delivers a verified add acknowledgement to its own caller', async () => {
  const notify = vi.fn();
  add.mockResolvedValueOnce({
    ...ready,
    snapshot: snapshot({
      version: 2,
      lines: [
        cartLine({
          item: { productId: id, variantId: yellow.id },
          quantity: 1,
        }),
      ],
    }),
  });
  const view = open();
  await waitFor(() => expect(view.result.current.isHydrated).toBe(true));
  act(() => {
    view.result.current.addToCart(
      product({
        id,
        slug: 'iphone-11',
        price: yellow.price,
        image: yellow.image,
      }),
      1,
      toCartSelection(
        { ...yellow, availability: 'in_stock', condition: 'used' },
        notify
      )
    );
  });
  await waitFor(() => expect(view.result.current.version).toBe(2));
  expect(notify).toHaveBeenCalledOnce();
});
