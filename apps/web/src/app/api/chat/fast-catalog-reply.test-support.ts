import type { ChatProductResult } from '@/ai/chat-product-result';
import { buildFastCatalogReply } from './fast-catalog-reply';

const categories = [{ id: 'phones', name: 'Smartphones', slug: 'smartphones' }];
const product: ChatProductResult = {
  brand: 'Apple',
  category: 'Smartphones',
  description: null,
  has_variants: false,
  id: 'phone-1',
  image_url: null,
  manage_stock: false,
  name: 'iPhone 16',
  price: 200_000,
  slug: 'iphone-16',
  status: 'active',
  stock: 0,
};

export { buildFastCatalogReply, type ChatProductResult, categories, product };
