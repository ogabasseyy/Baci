import { readOgabasseyChatCardContext } from '@/app/api/chat/read-ogabassey-chat-card-context';
import { chatHistoryContent } from './chat-history-content';
import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { it, expect } from 'vitest';
import type { ChatMessage } from './types';
import { useDirectChatChoices } from './use-direct-chat-choices';
it('binds scrollback changes to the originating message and focuses the latest click for the next question only', () => {
  const first = {
    id: 'first',
    slug: 'first',
    name: 'First phone',
    variantId: 'red',
  };
  const second = {
    id: 'second',
    slug: 'second',
    name: 'Second phone',
    variantId: 'black',
  };
  const { result } = renderHook(() => {
    const [messages, set] = useState<ChatMessage[]>([
      { role: 'model', text: 'Earlier', uiEvents: [{
        type:'present_products', title:'Phones', intent:'discover', products:[
          {id:first.id, slug:first.slug, name:first.name, price:500, stock:null, imageUrl:'https://example.com/blue',selection:{variant_id:'blue'},manageStock:false, hasVariants:true,brand:null,category:null,description:null},
        ]
      }] },
      { role: 'user', text: 'Compare' },
      { role: 'model', text: 'Later' },
    ]);
    return { messages, ...useDirectChatChoices(set) };
  });
  act(() => result.current.choose(2, second, 1));
  act(() => result.current.choose(0, { ...first, imageUrl: 'https://example.com/red', price:700 }, 3));
  act(() => result.current.choose(2, second, 2));
  const { messages, takeHistory } = result.current;
  expect(messages[0].uiEvents?.[0].products[0].selection).toEqual({ variant_id: 'red' });
  expect(messages[0].uiEvents?.[0].products[0].imageUrl).toBe('https://example.com/red');
  expect(messages[0].uiEvents?.[0].products[0].price).toBe(700);
  expect(messages[0].directChoice).toEqual(first);
  expect(messages[2].directChoice).toEqual(second);
  const hint=takeHistory(messages).at(-1);
  if(!hint) throw Error('missing focus');
  expect(hint.directChoice).toEqual(first);
  expect(readOgabasseyChatCardContext(chatHistoryContent(hint))?.focus).toMatchObject(first);
  expect(takeHistory(messages)).toEqual(messages);
});
