'use client';
import {storefrontSupport} from '@baci/shared/storefront';
import {type Dispatch,type SetStateAction,useState,useEffect,useRef} from 'react';
import type {ChatMessage} from './types';
export function useSupportChannel({storefrontSlug,owner,isOpen,isSanta,setInput,setMessages}:{
 storefrontSlug?:string; owner:string;isOpen:boolean;isSanta:boolean;
 setInput:(text:string)=>void;setMessages:Dispatch<SetStateAction<ChatMessage[]>>;
}){
  // ChatWidget remounts this hook on a change of shopper or merchant.
  const [channel] = useState(() => {
    const slug = storefrontSlug?.trim();
    if (isSanta || !slug) return;
    const key = JSON.stringify(['baci.support', slug, owner]);
    return storefrontSupport({
      slug, endpoint: '/api/chat', uuid: () => crypto.randomUUID(),
      load: () => sessionStorage.getItem(key) ?? '',
      save: (value) => sessionStorage.setItem(key, value),
    });
  });
  const [supportOffline,setSupportOffline]=useState(false);
  const generation=useRef(0);
  async function leaveSupport(){
    generation.current++;
    await channel?.reset();
    generation.current++;
    setInput('');
    setRestoring(false);
    setSupportOffline(false);
  }
  const [restoring,setRestoring]=useState(()=>!!channel?.active());

  useEffect(() => {
    if (!isOpen || !channel || isSanta) return;
    const poll = () => {
      const current=generation.current;
      void channel.poll().then((batch) => {
          if(current!==generation.current)return;
        if(!batch)return;
          // A draft addressed to the team must never cross into the AI channel.
          if (batch.closed) setInput('');
          setSupportOffline(false);
          setRestoring(false);
          if (!batch.messages.length && !batch.closed) return;
        setMessages((old) => [
          ...old,
          ...batch.messages.map((message) => ({
            supportOnly: true,
            role: message.sender === 'customer' ? 'user' as const : 'model' as const,
            text: message.sender === 'store' ? 'Support: ' + message.text : message.text,
          })),
          ...(batch.closed ? [{role:'model' as const,supportOnly:true,text:'Human support has ended. Your next message will go to the AI assistant.',}] : []),
        ]);
      }).catch(() => {if(current===generation.current)setSupportOffline(true)});
    };
    poll();
    const timer = setInterval(poll, 5000);
    return () => clearInterval(timer);
  }, [channel,isOpen,isSanta,setInput,setMessages]);


return {channel,restoring,supportOffline,leaveSupport};
}
