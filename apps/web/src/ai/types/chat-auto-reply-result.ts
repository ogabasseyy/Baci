import type {
  ChatAutoReply,
  ChatComparisonCard,
  ChatDeliveryQuote,
  ChatSpecHighlight,
  ChatSuggestion,
  checkoutNameSchema,
} from '@/schemas/chat-auto-reply';
import type { ChatSantaOffer } from '@/schemas/chat-santa-offer';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import type { ChatAutoReplyProduct } from '../chat-auto-reply-product';

export type ChatAutoReplyResult =
  | {
      ok: true;
      reply: ChatAutoReply;
      santaOffers?: ChatSantaOffer[];
      cards?: ChatAutoReplyProduct[];
      /** Store identity from the verified tenant used to build the cards. */
      storeSlug?: string;
      comparisonCard?: ChatComparisonCard;
      shoppingState?: ShoppingState;
      specHighlights?: ChatSpecHighlight[];
      deliveryQuote?: ChatDeliveryQuote;
      suggestions?: ChatSuggestion[];
      checkoutNameRequested?: true;
      checkoutName?: ReturnType<typeof checkoutNameSchema.parse>;
      cartAction?: {
        slug: string;
        options: NonNullable<ChatAutoReply['cartOptions']>;
      };
    }
  | { ok: false; reason: 'rate_limited' | 'unavailable' };
