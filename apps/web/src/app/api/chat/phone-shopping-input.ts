import type { ChatProductResult } from '@/ai/chat-product-result';
import type { EkaetteProductSpecResult } from '@/ai/ekaette-product-research';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import type { compileShoppingIntent } from '@/lib/ekaette-shopping/compile-shopping-intent';
import type {
  DecisionContext,
  DecisionEvidence,
} from '@/lib/ekaette-shopping/rank-phone-specs';
import type { PhoneAssessment } from '@/schemas/ekaette-phone-ranking';
import type { resolvePhoneIntent } from './ogabassey-phone-intent';

type InspectedPhoneCard = ChatwootProductCard & {
  inventory?: { managed: boolean; quantity: number | null };
};

export type PhoneShoppingInput = {
  messages: Parameters<typeof resolvePhoneIntent>[0];
  currency: string;
  plannedIntent?: NonNullable<ReturnType<typeof compileShoppingIntent>>;
  search: (model: string, maxPrice?: number) => Promise<ChatProductResult[]>;
  findProduct?: (id: string) => Promise<ChatProductResult | null>;
  inspect: (
    slug: string
  ) => Promise<InspectedPhoneCard | 'unsupported_condition_offers' | null>;
  recommend?: (
    evidence: readonly DecisionEvidence[],
    context: DecisionContext
  ) => Promise<0 | 1 | null | PhoneAssessment>;
  research?: (
    product: ChatProductResult,
    topic: EkaetteProductSpecResult['topic']
  ) => Promise<EkaetteProductSpecResult | null>;
};
