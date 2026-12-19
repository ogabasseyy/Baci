import type { ChatProductResult } from '@/ai/chat-product-result';
import { selectFastCatalogProducts } from './fast-catalog-eligibility';

const phone: ChatProductResult = {
  brand: 'Apple',
  category: 'Smartphones',
  description: null,
  has_variants: true,
  id: 'phone-1',
  image_url: null,
  manage_stock: false,
  name: 'iPhone 16',
  price: 100_000,
  slug: 'iphone-16',
  status: 'active',
  stock: 0,
  variant_model: 'sku_matrix',
};

const variants = [
  {
    id: 'wifi',
    product_id: 'phone-1',
    attributes: { sim_type: 'Wi-Fi Only' },
    price_override: 100_000,
    stock_quantity: 1,
  },
  {
    id: 'cellular',
    product_id: 'phone-1',
    attributes: { sim_type: 'Physical SIM' },
    price_override: 200_000,
    stock_quantity: 1,
  },
];

export { type ChatProductResult, phone, selectFastCatalogProducts, variants };
