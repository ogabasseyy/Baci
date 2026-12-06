import type { ChatProductResult } from '@/ai/chat-product-result';
import type { EkaetteProductSpecResult } from '@/ai/ekaette-product-research';
import type { summarizePhoneFacts } from './ogabassey-phone-facts';

export type PhoneShoppingResult = {
  line: string;
  products: ChatProductResult[];
  recheckedProductId?: string;
  catalogUnavailable?: boolean;
  facts?: ReturnType<typeof summarizePhoneFacts> | null;
  spec?: EkaetteProductSpecResult | null;
  productName?: string;
  unsupportedOffers?: boolean;
};
