import {
  merchantId,
  productId,
  variantId,
} from '@/lib/chatwoot/product-card-projection.test-support';
import { storefrontAgentUiContract as ui } from '@/schemas/storefront-agent-ui-contract';
export const headers = {
  host: 'ogabassey.com',
  origin: 'https://ogabassey.com',
  accept: ui.mediaType,
  [ui.productSelectionHeader]: '1',
};
export const messages = [
  { role: 'user' as const, content: 'Do you have an iPhone 11?' },
];
export const input = {
  merchantSlug: 'ogabassey',
  merchantId,
  currencyCode: 'NGN',
};
export const data = {
  merchantId,
  text: 'Here is the iPhone 11.',
  products: [{ id: productId, slug: 'iphone-11', variantId, price: 120000 }],
};
export const samplePhone = {
  id: productId,
  name: 'iPhone 11',
  slug: 'iphone-11',
  brand: null,
  category: null,
  description: null,
  imageUrl: null,
  hasVariants: true,
  variantModel: 'sku_matrix' as const,
  manageStock: false,
  stock: null,
  price: 120000,
};
export const historyEvent = {
  type: 'present_products' as const,
  intent: 'discover' as const,
  title: 'Found',
  products: [
    { ...samplePhone, slug: null, selection: { variant_id: variantId } },
  ],
};
export const unverifiedOffers = [
  'The red 512GB option is available.',
  'The iPhone 11 has only 3 remaining.',
  'The iPhone 11 is selling fast.',
  'The iPhone 11 is almost gone.',
  'The iPhone 11 is new.',
];
