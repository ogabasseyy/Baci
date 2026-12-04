import { expectTypeOf, it } from 'vitest';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import type { ChatAutoReplyProduct } from './chat-auto-reply-product';

it('supports lightweight links and optional preloaded storefront data', () => {
  expectTypeOf<{
    name: string;
    slug: string;
  }>().toExtend<ChatAutoReplyProduct>();
  expectTypeOf<ChatAutoReplyProduct['initialProduct']>().toEqualTypeOf<
    ChatwootProductCard | undefined
  >();
});
