'use client';

import { useState } from 'react';
import { CheckoutThemeProvider } from '@/components/checkout-theme-provider';
import { ChatCartCheckoutReview } from '@/components/storefront/ogabassey/components/chat/chat-cart-checkout-review';
import { CartPageSummaryPanel } from '@/components/storefront/ogabassey/pages/cart-page-summary-panel';
import { CheckoutPage } from '@/components/storefront/ogabassey/pages/checkout-page';
import { ChatInput } from '@/components/storefront/santa-chat/chat-input';
import { ChatMessage } from '@/components/storefront/santa-chat/chat-message';
import { useSantaChat } from '@/components/storefront/santa-chat/use-santa-chat';
import { useCart } from '@/hooks/cart';
import { StorefrontCartProvider } from '@/hooks/cart/storefront-cart-provider';
import '@/app/(storefront)/storefront-core.css';
import '@/app/(storefront)/storefront-full.css';
import { merchant } from '../../../fixtures';

// Mount the production wish controller and composer without the themed
// welcome screen's Google Fonts dependency in this offline fixture.
function SantaWishChat() {
  const chat = useSantaChat(merchant.slug);
  if (chat.showWelcome)
    return (
      <button type="button" onClick={chat.handleStartChat}>
        Chat with Santa
      </button>
    );
  return (
    <section aria-label="Santa wish chat">
      {chat.messages.map((message) => (
        <ChatMessage key={message.id} message={message} />
      ))}
      {chat.error && <p role="alert">{chat.error}</p>}
      <div ref={chat.messagesEndRef} />
      <ChatInput
        onSendMessage={chat.handleSendMessage}
        isLoading={chat.isLoading}
      />
    </section>
  );
}

function SantaWishCheckout() {
  const [showCheckout, setShowCheckout] = useState(false);
  const cart = useCart();
  if (showCheckout) return <CheckoutPage />;
  return (
    <main>
      <SantaWishChat />
      <section aria-label="Santa wish cart">
        <CartPageSummaryPanel
          displayCartTotal={cart.cartTotal}
          hasNonNegotiableCartItem={false}
          hasPriceNegotiation={false}
          onCheckoutClick={() => setShowCheckout(true)}
          onOpenTotalNegotiation={() => undefined}
        />
        <ChatCartCheckoutReview
          items={cart.cart}
          currencyCode="NGN"
          merchantId={merchant.id}
          merchantSlug={cart.merchantSlug}
          sharedCartEnabled={cart.sharedCartEnabled}
          sharedCartRef={cart.sharedCartRef}
          syncStatus={cart.syncStatus}
          refreshSharedCart={cart.refreshSharedCart}
        />
      </section>
    </main>
  );
}

export default function Page() {
  return (
    <CheckoutThemeProvider>
      <StorefrontCartProvider
        merchantId={merchant.id}
        merchantSlug={merchant.slug}
        sharedCartEnabled
      >
        <SantaWishCheckout />
      </StorefrontCartProvider>
    </CheckoutThemeProvider>
  );
}
