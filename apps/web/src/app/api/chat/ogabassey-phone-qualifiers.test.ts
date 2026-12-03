import { describe, expect, it, vi } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { resolvePhoneIntent } from './ogabassey-phone-intent';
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

describe('named phone qualifiers', () => {
  it('attaches qualifiers before each phone to the matching model', () => {
    const result = resolvePhoneIntent([
      user('Compare used 128GB iPhone 11 vs 256GB Galaxy S22 Ultra'),
    ]);
    expect(result?.selectionFor('iphone 11')).toMatchObject({
      storage: [128],
      conditions: ['used'],
    });
    expect(result?.selectionFor('galaxy s22 ultra')).toMatchObject({
      storage: [256],
      conditions: [],
    });
  });

  it('treats 8GB RAM as a technical question and checks the actual 256GB storage option', async () => {
    const research = vi.fn(async () => null);
    const reply = await answerPhoneShopping({
      messages: [user('Does the iPhone 16 256GB have 8GB RAM?')],
      currency: 'NGN',
      search: async () => [{ ...iphone, name: 'Apple iPhone 16 256GB' }],
      inspect: async () => ({
        name: 'Apple iPhone 16 256GB',
        slug: 'iphone-16',
        price: 550000,
        currency: 'NGN',
        availability: 'in_stock',
        variants: [],
      }),
      research,
    });
    expect(research).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Apple iPhone 16 256GB' }),
      'processor and memory specifications'
    );
    expect(reply?.text).toContain('In stock, ₦550,000');
    expect(reply?.text).not.toContain('(8 GB');
  });

  it('chooses the named storage and condition listing before inspecting it', async () => {
    const names = [
      'Apple iPhone 16 128GB used',
      'Apple iPhone 16 256GB new',
      'Apple iPhone 16 256GB used',
    ];
    const inspect = vi.fn(async (slug: string) => ({
      name: names[Number(slug.at(-1))],
      slug,
      price: 550000,
      currency: 'NGN',
      availability: 'in_stock' as const,
      variants: [],
    }));
    const reply = await answerPhoneShopping({
      messages: [user('How much is a used iPhone 16 with 256GB?')],
      currency: 'NGN',
      search: async () =>
        names.map((name, index) => ({
          ...iphone,
          id: `phone-${index}`,
          slug: `iphone-16-${index}`,
          name,
        })),
      inspect,
    });
    expect(inspect).toHaveBeenCalledExactlyOnceWith('iphone-16-2');
    expect(reply?.text).toContain('In stock, ₦550,000');
    expect(reply?.events[0].products.map(({ slug }) => slug)).toEqual([
      'iphone-16-2',
    ]);
  });
});
