import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@/lib/supabase/client';
import { saveCartToStorage } from './cart-storage';
import {
  cartItem,
  cartLine,
  MERCHANT_ID,
  mockAdopted,
  resetCartSessionHintForTests,
  SLUG,
} from './shared-cart-provisioning.test-support';
import { useSharedCart } from './use-shared-cart';

vi.mock('@/lib/supabase/client', () => ({ createClient: vi.fn() }));
vi.mock('./shared-cart-client', async () => ({
  ...(await import('./shared-cart-products')),
  bootstrapSharedCart: vi.fn(),
  createSharedCart: vi.fn(),
  fetchSharedCartSnapshot: vi.fn(),
  sendSharedCartCommand: vi.fn(),
}));

const black = 'https://cdn.example.test/black.avif';
const yellow = 'https://cdn.example.test/yellow.avif';
const red = 'https://cdn.example.test/red.avif';
function line(color: string, variantId?: string) {
  return cartLine({
    id: `line-${color}`,
    item: {
      productId: 'prod-1',
      variantId,
      options: { color, storage: '256GB' },
    },
  });
}
function catalog(variants: unknown[], colors: unknown = {}, failed = false) {
  const rows = [
    {
      id: 'prod-1',
      name: 'Phone',
      status: 'active',
      merchant_id: MERCHANT_ID,
      images: [black],
      color_images: colors,
    },
  ];
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn(),
    in: vi.fn().mockReturnThis(),
  };
  query.eq.mockImplementation((column) =>
    column === 'status' ? { data: rows, error: null } : query
  );
  const filter = vi.fn().mockImplementation(async () => {
    if (failed) throw new Error('offline');
    return { data: variants, error: null };
  });
  const rpc = vi.fn(() => ({
    select: () => ({ abortSignal: vi.fn().mockReturnThis(), in: filter }),
  }));
  vi.mocked(createClient).mockReturnValue({ from: () => query, rpc } as never);
  return { rpc, filter, query };
}
const mount = () =>
  renderHook(() =>
    useSharedCart({
      merchantId: MERCHANT_ID,
      merchantSlug: SLUG,
      sessionGeneration: 1,
    })
  );
describe('shared cart selected images', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    resetCartSessionHintForTests();
  });
  it('keeps two colours of the same phone distinct on adoption and reload', async () => {
    const { rpc, filter } = catalog([
      {
        id: 'r',
        product_id: 'prod-1',
        primary_image: 'javascript:bad',
        images: [{ url: red }],
      },
      { id: 'y', product_id: 'prod-1', primary_image: yellow, images: [black] },
    ]);
    mockAdopted(3, [line('Yellow', 'y'), line('Red', 'r')]);
    const hook = mount();
    await waitFor(() =>
      expect(hook.result.current.cart.map((x) => x.image)).toEqual([
        yellow,
        red,
      ])
    );
    expect(hook.result.current.cart.map((x) => x.imageLarge)).toEqual([
      yellow,
      red,
    ]);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(filter).toHaveBeenCalledWith('id', ['y', 'r']);
    const saved = hook.result.current.cart;
    hook.unmount();
    saveCartToStorage(saved, SLUG);
    const reloaded = mount();
    await waitFor(() => expect(reloaded.result.current.version).toBe(3));
    expect(reloaded.result.current.cart.map((x) => x.image)).toEqual([
      yellow,
      red,
    ]);
  });
  it('repairs pre-fix confirmed entries instead of trusting the old parent photo', async () => {
    catalog([{ id: 'y', product_id: 'prod-1', primary_image: yellow }]);
    saveCartToStorage(
      [
        cartItem({
          serverLineId: 'line-Yellow',
          catalogPlaceholder: false,
          variantId: 'y',
          selectedColor: 'Yellow',
          selectedStorage: '256GB',
          image: black,
          imageLarge: black,
        }),
      ],
      SLUG
    );
    mockAdopted(3, [line('Yellow', 'y')]);
    const { result } = mount();
    await waitFor(() => expect(result.current.cart[0]?.image).toBe(yellow));
  });
  it('rejects a foreign variant and falls back only to the matching colour', async () => {
    const { query } = catalog(
      [{ id: 'y', product_id: 'other', primary_image: red }],
      { ' yellow ': ['data:bad', yellow] }
    );
    mockAdopted(3, [line('Yellow', 'y')]);
    const { result } = mount();
    await waitFor(() => expect(result.current.cart[0]?.image).toBe(yellow));
    expect(query.select).toHaveBeenCalledWith(
      expect.stringContaining('color_images')
    );
    expect(query.eq).toHaveBeenCalledWith('merchant_id', MERCHANT_ID);
  });
  it('does not lose cart totals or show another colour during an image lookup failure', async () => {
    catalog([], { Black: [black] }, true);
    mockAdopted(3, [line('Yellow', 'y')]);
    const { result } = mount();
    await waitFor(() =>
      expect(result.current.cart[0]).toMatchObject({
        name: 'Phone',
        price: 100,
        selectedColor: 'Yellow',
        image: '/placeholder.png',
      })
    );
  });
  it('handles a colour-only line and a simple product without a variant request', async () => {
    const { rpc } = catalog([], { Yellow: [yellow] });
    mockAdopted(3, [line('yellow'), cartLine()]);
    const { result } = mount();
    await waitFor(() =>
      expect(result.current.cart.map((x) => x.image)).toEqual([yellow, black])
    );
    expect(rpc).not.toHaveBeenCalled();
  });
  it('looks up product and variant IDs with the same casing rules as cart identity', async () => {
    catalog([
      {
        id: 'y',
        product_id: 'prod-1',
        primary_image: yellow,
        attributes: { color: 'Yellow' },
      },
    ]);
    const upper = line('Yellow', 'Y');
    mockAdopted(3, [
      { ...upper, item: { ...upper.item, productId: 'PROD-1' } },
    ]);
    const { result } = mount();
    await waitFor(() => expect(result.current.cart[0]?.image).toBe(yellow));
  });
  it('matches the label rather than a conflicting same-product variant photo', async () => {
    catalog(
      [
        {
          id: 'y',
          product_id: 'prod-1',
          primary_image: black,
          attributes: { colour: 'Black' },
        },
      ],
      { Yellow: [yellow] }
    );
    mockAdopted(3, [line('Yellow', 'y')]);
    const { result } = mount();
    await waitFor(() => expect(result.current.cart[0]?.image).toBe(yellow));
  });
});
