import { expect, it, vi } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import type { EkaetteProductSpecResult } from '@/ai/ekaette-product-research';
import { answerPhoneShopping } from './ogabassey-phone-shopping';

const user = (content: string) => ({ role: 'user' as const, content });
const iphone: ChatProductResult = {
  id: 'iphone',
  slug: 'iphone-16',
  name: 'Apple iPhone 16',
  brand: 'Apple',
  category: 'Phones',
  image_url: null,
  description: null,
  has_variants: false,
  manage_stock: true,
  stock: 5,
  price: 550000,
  status: 'active',
};

it.each([
  false,
  true,
])('answers a technical question across tied listings (also asks for price: %s)', async (asksForPrice) => {
  const inspect = vi.fn(async () => null);
  const research = vi.fn(
    async (
      _product: ChatProductResult,
      topic: EkaetteProductSpecResult['topic']
    ) => ({
      productName: 'Apple iPhone 16',
      summary: 'It has a 48MP Fusion camera.',
      source: 'https://support.apple.com/en-us/121029',
      topic,
    })
  );
  const reply = await answerPhoneShopping({
    messages: [
      user(
        asksForPrice
          ? 'What camera does the iPhone 16 have, and how much is it?'
          : 'What camera does the iPhone 16 have?'
      ),
    ],
    currency: 'NGN',
    search: async () => [
      iphone,
      { ...iphone, id: 'other', slug: 'iphone-16-used' },
    ],
    inspect,
    research,
  });
  expect(research).toHaveBeenCalledExactlyOnceWith(
    iphone,
    'camera specifications'
  );
  expect(inspect).not.toHaveBeenCalled();
  expect(reply?.text).toContain('48MP Fusion camera');
  expect(reply?.text?.includes('several listings')).toBe(asksForPrice);
  expect(reply?.events).toEqual([]);
  expect(reply?.verifiedSources).toEqual([
    'https://support.apple.com/en-us/121029',
  ]);
});

it('does not assume which iPhone SE generation a technical question is about', async () => {
  const research = vi.fn(async () => null);
  const reply = await answerPhoneShopping({
    messages: [user('What camera does the iPhone SE have?')],
    currency: 'NGN',
    search: async () => [
      {
        ...iphone,
        id: 'se-2020',
        slug: 'se-2020',
        name: 'Apple iPhone SE 2020',
      },
      {
        ...iphone,
        id: 'se-2022',
        slug: 'se-2022',
        name: 'Apple iPhone SE 2022',
      },
    ],
    inspect: async () => null,
    research,
  });
  expect(research).not.toHaveBeenCalled();
  expect(reply?.text).toContain('several listings');
});
