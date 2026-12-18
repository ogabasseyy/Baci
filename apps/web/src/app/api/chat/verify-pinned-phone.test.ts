import { expect, it, vi } from 'vitest';
import { parsePhoneOptions } from './ogabassey-phone-options';
import { verifyPinnedPhone } from './verify-pinned-phone';

const phone = {
  id: 'phone',
  slug: 'iphone-15',
  name: 'iPhone 15 128GB',
  category: 'Phones',
  brand: 'Apple',
  description: null,
  image_url: null,
  price: 123,
  stock: 1,
  status: 'active' as const,
};
it('checks product identity, model and hard options before reusing the reference', async () => {
  const lookup = vi.fn().mockResolvedValue(phone);
  const verify = (id: string, model: string, size: string) =>
    verifyPinnedPhone(id, model, parsePhoneOptions(size), lookup);
  expect(await verify('phone', 'iphone 15', '128GB')).toBe(phone);
  expect(await verify('other', 'iphone 15', '128GB')).toBeUndefined();
  expect(await verify('phone', 'iphone 14', '128GB')).toBeUndefined();
  expect(await verify('phone', 'iphone 15', '256GB')).toBeUndefined();
  lookup.mockRejectedValueOnce(new Error('offline'));
  expect(await verify('phone', 'iphone 15', '128GB')).toBeUndefined();
});
