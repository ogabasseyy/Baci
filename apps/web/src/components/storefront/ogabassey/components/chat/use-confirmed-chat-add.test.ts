import {act,renderHook} from '@testing-library/react';
import {expect,it,vi} from 'vitest';
import {useConfirmedChatAdd} from './use-confirmed-chat-add';
it('does not treat failed sync or another SKU as a confirmed add',()=>{
 const open=vi.fn(),notice=vi.fn();
 const {result,rerender}=renderHook(({syncStatus}:{syncStatus:'pending'|'error'|'synced'})=>useConfirmedChatAdd({cart:[],syncStatus,setIsCartOpen:open},notice),{initialProps:{syncStatus:'pending' as 'pending'|'error'|'synced'}});
 act(()=>result.current.track('item','sku'));
 expect(result.current.saving).toBe(true);
 rerender({syncStatus:'error'});
 expect(open).not.toHaveBeenCalled();
 expect(notice).toHaveBeenCalled();
 expect(result.current.saving).toBe(false);
});
