import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useShareGiftCode } from './use-share-gift-code';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc }) }));

const cart = {
  merchantId: 'store',
  productIds: ['phone'],
  cartTotal: 100,
  shareEarn: true,
  onRemove: vi.fn(),
};

it('prefills the invite and previews it against the current cart', async () => {
  const cookie = vi
    .spyOn(document, 'cookie', 'get')
    .mockReturnValue('oga_gift=amy');
  const clear = vi
    .spyOn(document, 'cookie', 'set')
    .mockImplementation(() => {});
  try {
    rpc.mockResolvedValueOnce({ data: 'Case', error: null });
    const { result } = renderHook(() => useShareGiftCode(cart));
    expect(result.current.code).toBe('@amy');
    expect(clear).toHaveBeenCalledWith(expect.stringContaining('Max-Age=0'));
    expect(await result.current.validateGift?.()).toMatchObject({
      valid: true,
      code: '@AMY',
      giftCart: JSON.stringify(['store', ['phone'], 100]),
    });
    expect(rpc).toHaveBeenCalledWith('share_gift', {
      p_merchant: 'store',
      p_handle: 'AMY',
      p_products: ['phone'],
    });
  } finally {
    clear.mockRestore();
    cookie.mockRestore();
  }
});

it('removes applied gifts only when the cart changes or sharing is disabled', () => {
  const appliedDiscount = {
    valid: true,
    code: '@AMY',
    discount_type: 'fixed' as const,
    discount_value: 0,
    giftCart: JSON.stringify(['store', ['phone'], 100]),
  };
  const { rerender } = renderHook(
    (props) => useShareGiftCode({ ...props, appliedDiscount }),
    { initialProps: cart }
  );
  expect(cart.onRemove).not.toHaveBeenCalled();
  rerender({ ...cart, productIds: ['tablet'] });
  expect(cart.onRemove).toHaveBeenCalledTimes(1);
  rerender({ ...cart, shareEarn: false });
  expect(cart.onRemove).toHaveBeenCalledTimes(2);
});
