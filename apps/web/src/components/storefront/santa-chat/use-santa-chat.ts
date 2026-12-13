'use client';

import type { SantaWishOffer } from '@baci/shared/lib/santa-wish-offer';
import { useEffect, useRef, useState } from 'react';
import { SANTA_GREETING } from '@/ai/prompts/santa';
import { getMerchantCartState } from '@/hooks/cart/merchant-cart-storage';
import {
  canAddSantaOffer,
  resolveSantaMerchantCurrency,
} from '@/hooks/cart/santa-offer-add';
import { useCart } from '@/hooks/use-cart';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { santaProductLookupResponseSchema } from '@/schemas/santa-product-lookup';
import { readSantaMerchantSlug } from './read-santa-merchant-slug';
import {
  SantaChatAvailabilityError,
  type SantaDialogMessage,
  streamSantaReply,
} from './stream-santa-reply';
import type { ChatMessage as ChatMessageType } from './types';

/**
 * Owns Santa dialog orchestration: chat replies, server-attested
 * tenant adoption, and tenant-scoped cart wishes. The dialog component
 * renders from this state.
 */
export function useSantaChat(
  storefrontSlug?: string,
  customerEmail?: string | null
) {
  const [showWelcome, setShowWelcome] = useState(true);
  const [messages, setMessages] = useState<SantaDialogMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cartNotification, setCartNotification] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const isMountedRef = useRef(true);
  const abortControllerRef = useRef<AbortController | null>(null);
  const notificationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const merchant = useMerchantSafe()?.merchant;

  // Cart integration
  const {
    addToCart,
    cart,
    cartCount,
    merchantSlug: cartMerchantSlug,
    setMerchantSlug,
    sharedCartEnabled,
  } = useCart();

  // Server-attested tenant, adopted from Santa response headers. Nothing is
  // assumed on mount: cart actions wait for the first attested reply.
  const [merchantSlug, setResolvedMerchantSlug] = useState<string | null>(null);

  // Cleanup abort/timers on unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortControllerRef.current?.abort();
      if (notificationTimerRef.current)
        clearTimeout(notificationTimerRef.current);
    };
  }, []);

  const handleMerchantSlug = (slug: string) => {
    setResolvedMerchantSlug(slug);
    setMerchantSlug(slug);
  };

  const showNotification = (msg: string) => {
    if (notificationTimerRef.current)
      clearTimeout(notificationTimerRef.current);
    setCartNotification(msg);
    notificationTimerRef.current = setTimeout(
      () => setCartNotification(null),
      3000
    );
  };

  const handleAddToCart = async (
    offer: SantaWishOffer,
    replyMerchantSlug: string
  ) => {
    const changedNotice =
      'Santa’s offer is no longer available. Ask Santa for a fresh price.';
    const expectedCurrency = resolveSantaMerchantCurrency(
      merchant,
      replyMerchantSlug
    );
    if (
      Date.parse(offer.expiresAt) <= Date.now() ||
      (expectedCurrency !== null &&
        expectedCurrency !== offer.currency.trim().toUpperCase())
    ) {
      showNotification(changedNotice);
      return;
    }
    try {
      const response = await fetch('/api/chat/santa/product', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-baci-storefront-slug': replyMerchantSlug,
        },
        body: JSON.stringify({
          name: offer.name,
          productId: offer.productId,
          santaOfferId: offer.santaOfferId,
          catalogPrice: offer.catalogPrice,
          grantedPrice: offer.grantedPrice,
        }),
        signal: AbortSignal.timeout(8000),
      });

      if (!isMountedRef.current) return;
      if (!response.ok) {
        showNotification(changedNotice);
        return;
      }

      const resolvedMerchantSlug = readSantaMerchantSlug(response);
      if (resolvedMerchantSlug !== replyMerchantSlug) {
        console.error('[Santa Cart] Resolved tenant differs from storefront', {
          expectedMerchantSlug: replyMerchantSlug,
          resolvedMerchantSlug,
        });
        showNotification(
          'Open the resolved storefront before adding this wish'
        );
        return;
      }

      const parsedPayload = santaProductLookupResponseSchema.safeParse(
        await response.json()
      );
      if (!isMountedRef.current) return;
      if (!parsedPayload.success) {
        showNotification(changedNotice);
        return;
      }
      const { currency, product } = parsedPayload.data;
      if (
        !product ||
        product.id !== offer.productId ||
        product.slug !== offer.slug ||
        currency !== offer.currency
      ) {
        showNotification(changedNotice);
        return;
      }
      if (product.manage_stock && (product.stock ?? 0) <= 0) {
        showNotification(`"${offer.name}" is out of stock`);
        return;
      }

      const currentCart =
        cartMerchantSlug === resolvedMerchantSlug
          ? cart
          : getMerchantCartState(resolvedMerchantSlug).cart;
      if (
        currentCart.some(
          (line) =>
            line.id === offer.productId || line.cartItemId === offer.productId
        )
      ) {
        showNotification(
          `"${offer.name}" is already in your cart. Remove it before asking Santa to add the offer.`
        );
        return;
      }
      if (!canAddSantaOffer(offer, product, 1, false, currency)) {
        showNotification(changedNotice);
        return;
      }

      const onSettled = (outcome: 'applied' | 'rejected') => {
        if (!isMountedRef.current) return;
        showNotification(
          outcome === 'applied'
            ? `Check your cart for Santa’s price on ${offer.name}.`
            : `Could not add Santa’s offer for ${offer.name}. Check your cart before trying again.`
        );
      };
      if (sharedCartEnabled)
        showNotification('Checking Santa’s price in your cart…');
      const outcome = addToCart(product, 1, {
        santaOffer: sharedCartEnabled ? { ...offer, onSettled } : offer,
      });
      if (!sharedCartEnabled || outcome === 'rejected') onSettled(outcome);
    } catch (err) {
      if (isMountedRef.current) {
        console.error('[Santa Cart] Error adding to cart:', err);
        showNotification(changedNotice);
      }
    }
  };

  // Scroll to bottom on new messages
  // biome-ignore lint/correctness/useExhaustiveDependencies: Intentionally trigger scroll when messages array changes
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleStartChat = () => {
    setShowWelcome(false);
    // Add Santa's greeting
    setMessages([
      {
        id: 'greeting',
        role: 'assistant',
        content: SANTA_GREETING,
      },
    ]);
  };

  const sendMessage = (userMessage: string, imageUrl?: string) => {
    if (!userMessage.trim() && !imageUrl) return;

    const userMsg: SantaDialogMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: userMessage,
      imageUrl,
    };

    // Add user message to state
    const updatedMessages = [...messages, userMsg];
    setMessages(updatedMessages);
    setIsLoading(true);
    setError(null);

    streamSantaReply({
      updatedMessages,
      customerEmail,
      abortControllerRef,
      setMessages,
      onCartAction: handleAddToCart,
      expectedMerchantSlug: storefrontSlug ?? merchantSlug,
      onMerchantSlug: handleMerchantSlug,
    })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        console.error('Santa chat error:', err);
        setError(
          err instanceof SantaChatAvailabilityError
            ? err.message
            : "Oh dear, my elves are telling me there's a bit of a snowstorm interfering with our connection."
        );
      })
      .finally(() => {
        setIsLoading(false);
      });
  };

  const handleSendMessage = (message: Omit<ChatMessageType, 'role'>) => {
    sendMessage(message.content, message.imageUrl);
  };

  return {
    cartCount,
    cartNotification,
    error,
    handleSendMessage,
    handleStartChat,
    isLoading,
    merchantSlug,
    messages,
    messagesEndRef,
    showWelcome,
  };
}
