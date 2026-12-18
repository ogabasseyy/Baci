'use client';

import {storefrontSupport} from '@baci/shared/storefront';
import { isSantaGrantedPriceWithinCeiling } from '@baci/shared/lib';
import { useEffect, useRef, useState } from 'react';
import { useCart } from '@/hooks/cart';
import { findMergingCartLineIndex } from '@/hooks/cart/find-merging-cart-line';
import { getMerchantCartState } from '@/hooks/cart/merchant-cart-storage';
import { SANTA_MERCHANT_SLUG_HEADER } from '@/lib/agentic/santa-merchant-slug-header';
import {
  parseSantaActions,
  stripSantaActions,
} from '@/components/storefront/santa-chat/types';
import type { ChatCopyOptions, ChatMessage, SantaCartAction } from './types';
import {
  PROACTIVE_MESSAGES,
  resolveChatErrorFallback,
  resolveChatGreeting,
} from './types';
import { useDirectChatChoices } from './use-direct-chat-choices';
import { requestOgabasseyChatReply } from './request-ogabassey-chat-reply';
import { santaProductLookupResponseSchema } from '@/schemas/santa-product-lookup';

interface UseOgabasseyChat {
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  messages: ChatMessage[];
  choose: ReturnType<typeof useDirectChatChoices>['choose'];
  input: string;
  setInput: (value: string) => void;
  supportOffline?: boolean;
  leaveSupport?:()=>Promise<void>;
  isLoading: boolean;
  proactiveMsg: string | null;
  setProactiveMsg: (msg: string | null) => void;
  messagesEndRef: React.RefObject<HTMLDivElement | null>;
  handleSend: (messageText: string) => Promise<void>;
  handleSubmit: (e: React.FormEvent) => void;
  handleAddSantaWishToCart: (messageIndex: number, actionIndex?: number) => void;
}

export type UseOgabasseyChatOptions = ChatCopyOptions & { owner?: string };

export function useOgabasseyChat({
  owner = 'guest',
  isSanta,
  storefrontSlug,
  merchantName,
  assistantName,
  greeting,
  errorFallback,
}: UseOgabasseyChatOptions): UseOgabasseyChat {
  const { addToCart, applyNegotiatedPrice, setIsCartOpen, setMerchantSlug } =
    useCart();

  const [isOpen, setIsOpenState] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const { choose, takeHistory } = useDirectChatChoices(setMessages);
  const [input, setInput] = useState('');
  const [sending, setIsLoading] = useState(false);
  const [proactiveMsg, setProactiveMsg] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const pendingSantaActions = useRef(new Set<string>());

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
  async function leaveSupport(){
    await channel?.reset();
    setInput('');
    setRestoring(false);
    setSupportOffline(false);
  }
  const [restoring,setRestoring]=useState(()=>!!channel?.active());
  const isLoading=sending||restoring;
  useEffect(() => {
    if (!isOpen || !channel || isSanta) return;
    const poll = () => {
      void channel.poll().then((batch) => {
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
      }).catch(() => setSupportOffline(true));
    };
    poll();
    const timer = setInterval(poll, 5000);
    return () => clearInterval(timer);
  }, [channel, isOpen, isSanta]);

  // Proactive Nudge Logic
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!isOpen) {
        const randomMsg = PROACTIVE_MESSAGES[Math.floor(Math.random() * PROACTIVE_MESSAGES.length)];
        setProactiveMsg(randomMsg);
      }
    }, 3000);

    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [messages]);

  const setIsOpen = (open: boolean) => {
    if (open) {
      setProactiveMsg(null);
      setMessages((prev) =>
        prev.length > 0
          ? prev
          : [
              {
                role: 'model',
                localGreeting: true,
                text: resolveChatGreeting({
                  isSanta,
                  storefrontSlug,
                  merchantName,
                  assistantName,
                  greeting,
                }),
              },
            ]
      );
    }
    setIsOpenState(open);
  };

  // Ref to always read fresh messages (avoids stale closure in handleSend)
  const messagesRef = useRef(messages);
  useEffect(() => { messagesRef.current = messages; }, [messages]);

  const handleSend = async (messageText: string) => {
    if (!messageText.trim() || isLoading) return;

    const newMessage: ChatMessage = { role: 'user', text: messageText, ...(channel?.active() ? { supportOnly: true } : {}) };
    const history = takeHistory(messagesRef.current).filter((turn) => !turn.supportOnly);
    setMessages((prev) => [...prev, newMessage]);
    setInput('');
    setIsLoading(true);

    try {
      const aiReply = await requestOgabasseyChatReply(
        isSanta,
        history,
        messageText,
        storefrontSlug,
        isSanta ? undefined : channel
      );

      // Check if Santa granted wishes (parse every ACTION directive).
      let santaActions: SantaCartAction[] | undefined;
      if (isSanta) {
        const parsedActions = parseSantaActions(aiReply.text);
        if (parsedActions.length > 0) {
          santaActions = parsedActions.map((action) => ({
            productName: action.productName,
            price: action.price,
            added: false,
          }));
        }
      }

      // Clean the response text by removing Santa action directives for display.
      const displayText = stripSantaActions(aiReply.text);

      setMessages((prev) => [
        ...prev,
        {
          role: 'model',
          text: displayText,
          santaActions,
          ...(newMessage.supportOnly || channel?.active() ? { supportOnly: true } : {}),
          ...(aiReply.events.length > 0 ? { uiEvents: aiReply.events } : {}),
          ...(aiReply.action ? { orderAction: aiReply.action } : {}),
          ...(aiReply.shoppingState ? { shoppingState: aiReply.shoppingState } : {}),
          ...(aiReply.merchantSlug
            ? { merchantSlug: aiReply.merchantSlug }
            : {}),
        },
      ]);
    } catch (error) {
      console.error('Chat error:', error);
      setMessages((prev) => [
        ...prev,
        {
          role: 'model',
          requestFailed: true,
          text: resolveChatErrorFallback({ isSanta, errorFallback }),
        },
      ]);
    }
    setIsLoading(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    handleSend(input);
  };

  const handleAddSantaWishToCart = async (
    messageIndex: number,
    actionIndex = 0
  ) => {
    const message = messages[messageIndex];
    const santaAction = Array.isArray(message?.santaActions)
      ? message.santaActions[actionIndex]
      : message?.santaAction;
    const expectedMerchantSlug = storefrontSlug?.trim();
    const actionKey = `${messageIndex}:${actionIndex}`;
    if (
      !santaAction ||
      santaAction.added ||
      !expectedMerchantSlug ||
      pendingSantaActions.current.has(actionKey)
    ) return;
    // The wish is only fulfillable against the tenant that attested the
    // reply it came from — never a silent cross-storefront add.
    const replyMerchantSlug = message.merchantSlug;
    if (!replyMerchantSlug) {
      console.error('[Santa Cart] Missing resolved merchant slug');
      return;
    }
    if (replyMerchantSlug !== expectedMerchantSlug) {
      console.error('[Santa Cart] Resolved tenant differs from storefront', {
        expectedMerchantSlug,
        replyMerchantSlug,
      });
      return;
    }
    setMerchantSlug(replyMerchantSlug);
    pendingSantaActions.current.add(actionKey);

    try {
      const response = await fetch('/api/chat/santa/product', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-baci-storefront-slug': expectedMerchantSlug,
        },
        body: JSON.stringify({ name: santaAction.productName }),
      });
      if (
        !response.ok ||
        response.headers.get(SANTA_MERCHANT_SLUG_HEADER) !== expectedMerchantSlug
      ) {
        return;
      }
      const parsedPayload = santaProductLookupResponseSchema.safeParse(
        await response.json()
      );
      if (!parsedPayload.success) return;
      const product = parsedPayload.data.product;
      if (!product) return;
      // Mirror the cart's out-of-stock guard so the action is not marked
      // added when addToCart silently refuses the line.
      if (product.manage_stock && (product.stock ?? 0) <= 0) return;

      // addToCart merges into an existing line for the same product, and the
      // negotiated unit price would then reprice previously added units too.
      // Only negotiate fresh lines so the grant covers exactly the added unit.
      // Existence uses the shared merge matcher against the adopted
      // merchant's saved cart — the exact cart setMerchantSlug loaded above
      // and addToCart merges into — never the hook's `cart` snapshot, which
      // still holds the pre-switch cart.
      const lineAlreadyExists =
        findMergingCartLineIndex(
          getMerchantCartState(expectedMerchantSlug).cart,
          product
        ) >= 0;
      // A rejection leaves the action unmarked so the shopper can retry
      // once stock frees up; the negotiated grant only applies to a
      // line that actually landed.
      if (addToCart(product, 1) === 'rejected') {
        return;
      }
      // The model price is untrusted: only honor it inside the
      // server-computed per-product ceiling, otherwise keep catalog price.
      if (
        !lineAlreadyExists &&
        santaAction.price < product.price &&
        isSantaGrantedPriceWithinCeiling(
          product.price,
          santaAction.price,
          product.max_discount_percentage
        )
      ) {
        applyNegotiatedPrice?.(product.id, santaAction.price);
      }
      setMessages((previous) =>
        previous.map((candidate, index) =>
          index === messageIndex
            ? {
                ...candidate,
                santaAction:
                  !candidate.santaActions && candidate.santaAction
                    ? { ...candidate.santaAction, added: true }
                    : candidate.santaAction,
                santaActions: candidate.santaActions?.map((action, index) =>
                  index === actionIndex ? { ...action, added: true } : action
                ),
              }
            : candidate
        )
      );
      setIsCartOpen(true);
    } catch (error) {
      console.error('Santa cart lookup failed:', error);
    } finally {
      pendingSantaActions.current.delete(actionKey);
    }
  };

  return {
    isOpen,
    setIsOpen,
    messages,
    choose,
    input,
    setInput,
    supportOffline,leaveSupport,
    isLoading,
    proactiveMsg,
    setProactiveMsg,
    messagesEndRef,
    handleSend,
    handleSubmit,
    handleAddSantaWishToCart,
  };
}
