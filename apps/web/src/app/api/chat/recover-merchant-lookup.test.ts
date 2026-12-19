import { expect, it, vi } from 'vitest';
import { shoppingBrief } from '@/lib/ekaette-shopping/shopping-evidence';
import {
  lookupIdentity,
  recoverMerchantLookup,
  usesMerchantLookup,
} from './recover-merchant-lookup';

const { search, rpc } = vi.hoisted(() => ({ search: vi.fn(), rpc: vi.fn() }));
vi.mock('@/ai/chat-tool-handlers', () => ({
  handleSearchProducts: search,
  handleGetProductDetails: vi.fn(),
}));
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => ({ rpc }),
}));
const tenant = {
  merchantId: crypto.randomUUID(),
  merchantSlug: 'shop',
  businessName: 'Shop',
  currencyCode: 'NGN',
  agenticCheckoutEnabled: false,
  priceNegotiationEnabled: false,
};

it.each([
  'Is it still in stock?',
  'Is that one currently available?',
  'Is the second one still available?',
])('binds only an actual selection to %s', (text) => {
  expect(lookupIdentity(text, 'NGN')).toMatchObject({
    reference: 'single',
    refinements: '',
  });
});
it('keeps an unknown item type inside a merchant lookup', () => {
  const brief = shoppingBrief(
    'How much is an iPhone 13 replacement screen?',
    'NGN',
    { action: 'price', subject: null, priority: null }
  );
  expect(usesMerchantLookup(brief)).toBe(true);
  expect(brief.models).toEqual([]);
});
it('binds a second sentence to a named model before selecting the cheapest SKU', async () => {
  const text = 'How much is iPhone 13? I need 128GB.';
  const brief = shoppingBrief(text, 'NGN');
  const phone = {
    id: crypto.randomUUID(),
    name: 'iPhone 13',
    category: 'Phones',
    brand: 'Apple',
    slug: 'iphone-13',
    has_variants: true,
    manage_stock: true,
    status: 'active',
    stock: 2,
    price: 10000,
    image_url: null,
    description: null,
  };
  search.mockResolvedValue({ products: [phone], total: 1 });
  const variants = [64, 128].map((storage) => ({
    id: crypto.randomUUID(),
    product_id: phone.id,
    attributes: { Storage: `${storage}GB` },
    stock_quantity: 1,
    price_override: storage === 64 ? 10000 : 20000,
  }));
  rpc.mockResolvedValue({
    data: variants,
    count: variants.length,
    error: null,
  });
  const request = new Request('https://shop.test/api/chat');
  const res = await recoverMerchantLookup(
    request,
    request.signal,
    tenant,
    text,
    brief
  );
  const answer = await res.text();
  expect(answer).toMatch(/20,?000/);
  expect(answer).not.toMatch(/10,?000/);
});
