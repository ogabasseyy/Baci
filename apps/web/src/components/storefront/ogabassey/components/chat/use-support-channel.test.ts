// @vitest-environment jsdom
import {renderHook} from '@testing-library/react';
import {it,expect,vi} from 'vitest';
import {useSupportChannel} from './use-support-channel';
it('does not load a saved customer chat for another shopper',()=>{
 const key=JSON.stringify(['baci.support','hotel','owner']);
 sessionStorage.setItem(key,'a'.repeat(72));
 try{
 const {result}=renderHook(()=>useSupportChannel({isOpen:false,isSanta:false,owner:'guest',storefrontSlug:'hotel',setInput:vi.fn(),setMessages:vi.fn()}));
 expect(result.current.channel?.active()).toBe(false);
 }finally{sessionStorage.removeItem(key)}
});
