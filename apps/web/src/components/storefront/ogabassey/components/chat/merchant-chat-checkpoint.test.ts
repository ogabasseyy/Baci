import {afterEach,expect,it,vi} from 'vitest';
import {requestOgabasseyChatReply} from './request-ogabassey-chat-reply';
afterEach(()=>vi.unstubAllGlobals());
it('round trips only the attested store checkpoint without enabling order actions',async()=>{
 const checkpoint='ek1.02020202-2222-4444-8888-123456789012';
 const post=vi.fn(async()=>new Response('Hello',{headers:{'x-baci-santa-merchant-slug':'store-b','x-baci-shopping-state':checkpoint,'x-baci-chat-action':'orders'}}));
 vi.stubGlobal('fetch',post);
 const first=await requestOgabasseyChatReply(false,[],'Show me an iPhone 12','store-b');
 expect(first.shoppingState).toBe(checkpoint);
 expect(first.action).toBeUndefined();
 await requestOgabasseyChatReply(false,[{...first,role:'model'}],'Price?','store-b');
 expect(vi.mocked(global.fetch).mock.lastCall?.[1]?.headers).toMatchObject({'x-baci-shopping-state':checkpoint});
 await requestOgabasseyChatReply(false,[{...first,role:'model',merchantSlug:'elsewhere'}],'Price?','store-b');
 expect(vi.mocked(global.fetch).mock.lastCall?.[1]?.headers).not.toHaveProperty('x-baci-shopping-state');
});
