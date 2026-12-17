import { expect, it } from 'vitest';
import { giftHandle, previewGift, shareMessage } from './share-earn';

it('keeps normal coupons separate and accepts only complete handles', () => {
  expect(giftHandle('SAVE20')).toBeNull();
  expect(giftHandle('@ada')).toBe('ADA');
  expect(giftHandle('@ada\norder')).toBeNull();
  expect(giftHandle('@AB')).toBeNull();
});
it('discloses the commission in shared links', () => {
  expect(shareMessage('ADA')).toContain('https://ogabassey.com/r/ada');
  expect(shareMessage('ADA')).toContain('commission');
});
it('uses a zero cash discount and requires an eligible gift', async () => {
  const result = await previewGift('shop', 'ADA', ['phone'], async () => ({
    data: 'Case',
    error: null,
  }));
  expect(result).toMatchObject({
    valid: true,
    code: '@ADA',
    description: expect.stringContaining('Case'),
    discount_amount: 0,
  });
  expect(
    (
      await previewGift('shop', 'ADA', [], async () => ({
        data: null,
        error: null,
      }))
    ).valid
  ).toBe(false);
});
