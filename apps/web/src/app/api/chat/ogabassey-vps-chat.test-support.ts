import { chatHistoryContent } from '@/components/storefront/ogabassey/components/chat/chat-history-content';
import { DEFAULT_OGABASSEY_CHAT_GREETING } from '@/components/storefront/ogabassey/components/chat/types';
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
  text: 'For the iPhone 11, test both cameras before you buy.',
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

export const shoppingStarts = [
  {
    label: 'a greeting',
    turns: [
      { role: 'assistant' as const, content: DEFAULT_OGABASSEY_CHAT_GREETING },
    ],
  },
  {
    label: 'checkout',
    turns: [
      { role: 'user' as const, content: 'iPhone 11' },
      {
        role: 'assistant' as const,
        content: chatHistoryContent({
          role: 'model',
          text: 'Here you go',
          uiEvents: [historyEvent],
        }),
      },
      { role: 'user' as const, content: 'Proceed to checkout' },
      { role: 'assistant' as const, content: 'What is your email address?' },
      { role: 'user' as const, content: 'shopper@example.org' },
      { role: 'assistant' as const, content: 'Thank you.' },
    ],
  },
];

export const expectedOffer =
  'The used iPhone 11 in Yellow, 256GB is available to order online for ₦120,000.';
