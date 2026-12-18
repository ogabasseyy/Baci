'use client';
import '@/app/(storefront)/storefront-chat.css';
import { X } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { type FC, useEffect, useId, useRef } from 'react';
import { useDirectChatSupport } from '@/components/storefront/direct-chat-support';
import { requestChatwootOpen } from '@/components/storefront/request-chatwoot-open';
import { useCart } from '@/hooks/cart';
import { useOptionalCustomerAuth } from '@/contexts/customer-auth-context';
import { useMerchantSafe } from '@/hooks/merchant';
import { asRoute, joinRouteBasePath } from '@/lib/routes';
import { resolveStorefrontChatBrandSettings } from '@/lib/storefront-brand-settings';
import { useV2Theme } from '../../providers/v2-theme-context';
import { useOgabasseyScrollVisibility } from '../../scroll-visibility-store';
import { DirectChoiceContext } from './direct-choice-context';
import { ChatInput } from './chat-input';
import { ChatCartReview } from './chat-cart-review';
import { ChatLauncherButton } from './chat-launcher-button';
import { HolidayChatLink } from './holiday-chat-link';
import { ChatMessageBubble } from './chat-message';
import { ChatPanelHeader } from './chat-panel-header';
import { resolveSuggestionNavigationPath, SUGGESTIONS } from './types';
import { useChatOpenOnMount } from './use-chat-open-on-mount';
import { useOgabasseyChat } from './use-ogabassey-chat';
export interface ChatWidgetProps {
  openOnMount?: boolean;
  holidayCampaignHref?: string;
  holidayPhase?: 'off' | 'coming' | 'wishes';
}
const CHAT_MOBILE_OFFSET_ATTRIBUTES = {
  'data-mobile-offset-cart': '6.75rem',
  'data-mobile-offset-default': '1rem',
  'data-mobile-offset-product': '1rem',
  'data-mobile-offset-screen': '1rem',
} as const;
export const ChatWidget: FC<ChatWidgetProps> = (props) => {
  const slug = useMerchantSafe()?.merchant?.slug;
  const owner = useOptionalCustomerAuth()?.user?.id ?? 'guest';
  return <MerchantChat key={JSON.stringify([slug, owner])} {...props} owner={owner} />;
};
const MerchantChat: FC<ChatWidgetProps & { owner: string }> = ({
  owner,
  openOnMount = false,
  holidayCampaignHref,
  holidayPhase = 'off',
}) => {
  const hasSupportChat = useDirectChatSupport();
  const { isCartOpen, setIsCartOpen } = useCart();
  const { theme } = useV2Theme();
  const pathname = usePathname();
  const router = useRouter();
  const merchant = useMerchantSafe();
  const isFooterVisible = useOgabasseyScrollVisibility();
  const campaignHref = holidayPhase === 'off' ? undefined : holidayCampaignHref;
  const isSanta = !holidayCampaignHref && theme === 'santa';
  const showSantaLauncher = isSanta || Boolean(campaignHref);
  const chatBrand = resolveStorefrontChatBrandSettings(merchant?.merchant);
  const {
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
  } = useOgabasseyChat({
    owner,
    isSanta,
    storefrontSlug: merchant?.merchant?.slug,
    merchantName: chatBrand.merchantName,
    assistantName: chatBrand.assistantName,
    greeting: chatBrand.greeting,
    errorFallback: chatBrand.errorFallback,
  });
  const panelId = useId();
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const isPanelVisible = isOpen && !isCartOpen;

  useEffect(() => {
    if (isOpen) closeButtonRef.current?.focus({ preventScroll: true });
  }, [isOpen]);

  function closeChat() {
    setIsOpen(false);
    launcherRef.current?.focus({ preventScroll: true });
  }

  function openSupport() {
    closeChat();
    if (hasSupportChat === 'contact') {
      router.push(asRoute(joinRouteBasePath(merchant?.basePath ?? '', '/contact')));
      return;
    }
    requestChatwootOpen();
  }

  const handleSuggestionClick = (label: string) => {
    if (hasSupportChat && label === 'Contact support') {
      openSupport();
      return;
    }
    const suggestion = SUGGESTIONS.find((entry) => entry.label === label);
    const navigationPath = suggestion
      ? resolveSuggestionNavigationPath(suggestion, merchant?.basePath ?? '')
      : null;

    if (navigationPath) {
      setIsOpen(false);
      router.push(asRoute(navigationPath));
      return;
    }

    handleSend(label);
  };

  const isProductPage =
    pathname?.match(/\/[^/]+\/[^/]+\/[^/]+/) &&
    !pathname?.includes('/cart') &&
    !pathname?.includes('/checkout');
  const isCartPage = pathname?.includes('/cart');
  const footerOffset = isProductPage
    ? 'product'
    : isCartPage
      ? 'cart'
      : 'default';
  const mobileOffset = isFooterVisible ? footerOffset : 'screen';
  const anchorClasses = [
    'ogabassey-chat-anchor',
    isCartOpen && 'ogabassey-chat-anchor--hidden',
  ]
    .filter(Boolean)
    .join(' ');
  const buttonClasses = [
    'ogabassey-chat-button',
    isOpen && 'ogabassey-chat-button--open',
  ]
    .filter(Boolean)
    .join(' ');

  useChatOpenOnMount(openOnMount, setIsOpen);

  return (
    <div
      className={anchorClasses}
      data-direct-support={hasSupportChat || undefined}
      data-chat-expanded={isPanelVisible || undefined}
      data-mobile-offset={mobileOffset}
      {...CHAT_MOBILE_OFFSET_ATTRIBUTES}
    >
      {isOpen && (
        <div
          data-session-replay-block
          id={panelId}
          role="dialog"
          aria-labelledby={`${panelId}-title`}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !event.defaultPrevented) {
              event.preventDefault();
              event.stopPropagation();
              closeChat();
            }
          }}
          className={`ogabassey-chat-panel shadow-2xl ${isSanta ? 'border-store-primary/20' : 'border-store-border'} animate-in slide-in-from-bottom-5 fade-in duration-300 origin-bottom-right ring-1 ring-store-background-text/5`}
        >
          <ChatPanelHeader
            onCart={hasSupportChat ? () => setIsCartOpen(true) : undefined}
            onSupport={hasSupportChat ? openSupport : undefined}
            assistantName={chatBrand.assistantName}
            closeButtonRef={closeButtonRef}
            isSanta={showSantaLauncher}
            merchantName={chatBrand.merchantName}
            onClose={closeChat}
            panelId={panelId}
            storefrontSlug={merchant?.merchant?.slug}
          />

          <div
            className={`ogabassey-chat-conversation p-4 relative ${isSanta ? 'bg-store-primary/5' : 'bg-store-background'}`}
          >
            <div className="space-y-6 relative z-10">
              <div className="text-center">
                <span
                  className={`text-[10px] font-medium uppercase tracking-widest px-3 py-1 rounded-full ${isSanta ? 'bg-store-primary/10 text-store-primary' : 'bg-store-background-text/5 text-store-background-text/60'}`}
                >
                  Today
                </span>
              </div>

              <ChatCartReview />

              <div role="log" aria-label="Conversation" aria-busy={isLoading} className="space-y-6">
                {messages.map((msg, idx) => (
                  <DirectChoiceContext.Provider key={idx} value={(choice, started) => choose(idx, choice, started)}>
                    <ChatMessageBubble
                      message={msg}
                      index={idx}
                      festive={showSantaLauncher}
                      isSanta={isSanta}
                      onAddToCart={handleAddSantaWishToCart}
                    />
                  </DirectChoiceContext.Provider>
                ))}
                {isLoading && (
                  <div className="flex justify-start animate-in fade-in zoom-in duration-300">
                    <div
                      className={`rounded-2xl rounded-tl-none px-4 py-3 shadow-sm ${isSanta ? 'bg-store-background border border-store-primary/10' : 'bg-store-background border border-store-border'}`}
                    >
                      <div className="flex gap-1">
                        <span
                          className={`w-1.5 h-1.5 rounded-full animate-bounce ${isSanta ? 'bg-store-primary/60' : 'bg-store-background-text/40'}`}
                          style={{ animationDelay: '0ms' }}
                        />
                        <span
                          className={`w-1.5 h-1.5 rounded-full animate-bounce ${isSanta ? 'bg-store-primary/60' : 'bg-store-background-text/40'}`}
                          style={{ animationDelay: '150ms' }}
                        />
                        <span
                          className={`w-1.5 h-1.5 rounded-full animate-bounce ${isSanta ? 'bg-store-primary/60' : 'bg-store-background-text/40'}`}
                          style={{ animationDelay: '300ms' }}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
              <div ref={messagesEndRef} />
            </div>
          </div>

          {supportOffline && <div role="status">Support is reconnecting. <button type="button" className="underline" onClick={leaveSupport}>Leave support and return to AI</button></div>}
          <ChatInput
            input={input}
            setInput={setInput}
            isLoading={isLoading}
            isSanta={isSanta}
            showSuggestions={messages.length < 3 && !isLoading}
            onSubmit={handleSubmit}
            onSuggestionClick={handleSuggestionClick}
          />
          <div className="text-center mt-2">
            <p className="text-xs text-store-background-text/75">
              AI can make mistakes. Check product details before buying.
            </p>
          </div>
        </div>
      )}

      <div className="relative group">
        {!isOpen && isSanta && (
          <div className="absolute bottom-[90%] right-[85%] mr-[-20px] mb-[-10px] w-32 bg-store-background px-4 py-3 rounded-2xl rounded-tr-none shadow-xl border-2 border-store-primary/10 transform transition-[transform,opacity] duration-300 animate-in fade-in slide-in-from-bottom-4">
            <p className="text-sm font-bold text-store-background-text text-center leading-tight">
              Make a wish! {'\u2728'}
            </p>
            <div className="absolute -bottom-2 -right-1 size-3 bg-store-background rounded-full border-r border-b border-store-primary/10" />
            <div className="absolute -bottom-4 -right-3 size-2 bg-store-background/90 rounded-full border border-store-primary/10" />
          </div>
        )}

        {/* Proactive Nudge Bubble (Standard Mode) */}
        {!isOpen && !isSanta && proactiveMsg && (
          <div className="absolute bottom-[90%] right-[85%] mr-[-20px] mb-[-10px] w-48 bg-store-background px-4 py-3 rounded-2xl rounded-tr-none shadow-lg border border-store-primary/10 transform transition-[transform,opacity] duration-300 animate-in fade-in slide-in-from-bottom-4 z-40">
            <div className="text-store-background-text text-xs font-medium leading-relaxed">
              {proactiveMsg}
            </div>
            <div className="absolute -bottom-1.5 -right-1 size-4 bg-store-background rotate-45 border-r border-b border-store-primary/10" />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setProactiveMsg(null);
              }}
              aria-label="Dismiss chat suggestion"
              className="absolute -top-2 -left-2 inline-flex min-h-6 min-w-6 items-center justify-center bg-store-background hover:bg-store-background-text/10 rounded-full p-1 transition-colors"
            >
              <X size={10} className="text-store-background-text/70" />
            </button>
          </div>
        )}
        {campaignHref ? (
          <HolidayChatLink
            href={campaignHref}
            wishesOpen={holidayPhase === 'wishes'}
          />
        ) : null}
        <ChatLauncherButton
          ariaControls={isPanelVisible ? panelId : undefined}
          ariaExpanded={isPanelVisible}
          ariaHaspopup="dialog"
          buttonRef={launcherRef}
          className={buttonClasses}
          isFestive={showSantaLauncher}
          isOpen={isOpen}
          label={campaignHref && !isOpen ? 'Ask a question' : 'Toggle chat'}
          onClick={() => (isPanelVisible ? closeChat() : setIsOpen(true))}
        />
      </div>
    </div>
  );
};
