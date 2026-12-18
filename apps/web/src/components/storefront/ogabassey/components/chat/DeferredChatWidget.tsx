'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { StorefrontChatStyleLoader } from '@/app/(storefront)/storefront-chat-style-loader';
import {
  useChatwootLauncherSuppressed,
  useChatwootOpenAvailable,
  useChatwootSupportActive,
} from '@/components/storefront/chatwoot-widget';
import { useDirectChatSupport } from '@/components/storefront/direct-chat-support';
import { requestChatwootOpen } from '@/components/storefront/request-chatwoot-open';
import { useCart } from '@/hooks/cart';
import { isOgabasseyPurchasePath } from '../../is-ogabassey-purchase-path';
import { useOgabasseyScrollVisibility } from '../../scroll-visibility-store';
import { useSantaHolidayState } from '../../use-santa-holiday-state';
import { ChatLauncherButton } from './chat-launcher-button';
import type { ChatWidgetProps } from './ChatWidget';
import { HolidayChatLink } from './holiday-chat-link';

interface ChatWidgetModule {
  ChatWidget: React.ComponentType<ChatWidgetProps>;
}

interface DeferredChatWidgetProps {
  loadChatWidget?: () => Promise<ChatWidgetModule>;
  holidayCampaignHref?: string;
}

const CHAT_MOBILE_OFFSET_ATTRIBUTES = {
  'data-mobile-offset-cart': '6.75rem',
  'data-mobile-offset-default': '1rem',
  'data-mobile-offset-product': '1rem',
  'data-mobile-offset-screen': '1rem',
} as const;

// Module-scope so the dynamic import() expression stays outside the component
// body (React Compiler cannot lower import expressions). Code splitting is
// unaffected: the chunk still loads on first activation only.
const loadDefaultChatWidget = () => import('./ChatWidget');

function getMobileOffset(pathname: string | null) {
  const isProductPage =
    pathname?.match(/\/[^/]+\/[^/]+\/[^/]+/) &&
    !pathname.includes('/cart') &&
    !pathname.includes('/checkout');
  const isCartPage = pathname?.includes('/cart');

  if (isProductPage) {
    return 'product';
  }

  if (isCartPage) {
    return 'cart';
  }

  return 'default';
}

export function DeferredChatWidget({
  holidayCampaignHref,
  loadChatWidget,
}: DeferredChatWidgetProps) {
  const hasSupportChat = useDirectChatSupport();
  const { isCartOpen } = useCart();
  const chatwootLauncherSuppressed = useChatwootLauncherSuppressed();
  const chatwootOpenAvailable = useChatwootOpenAvailable();
  const pathname = usePathname();
  const chatwootReady = useChatwootSupportActive();
  const pendingOpenPath = useRef<string | null>(null);
  const isFooterVisible = useOgabasseyScrollVisibility();
  const [ChatRuntime, setChatRuntime] =
    useState<ChatWidgetModule['ChatWidget'] | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  const { phase } = useSantaHolidayState(Boolean(holidayCampaignHref));
  const campaignHref = phase === 'off' ? undefined : holidayCampaignHref;
  // Seasonal launcher artwork only renders for explicit holiday campaigns so
  // standard/theme views keep late images off the unloaded LCP path.
  const isSanta = Boolean(campaignHref);
  const hideHolidayChat = isSanta && isOgabasseyPurchasePath(pathname);
  const useFestiveChatwootLauncher =
    !hasSupportChat && chatwootOpenAvailable && Boolean(campaignHref);
  const showLauncher =
    useFestiveChatwootLauncher || (!chatwootLauncherSuppressed && !ChatRuntime);
  const footerOffset = getMobileOffset(pathname);
  const mobileOffset = isFooterVisible ? footerOffset : 'screen';
  const anchorClasses = [
    'ogabassey-chat-anchor',
    isCartOpen && 'ogabassey-chat-anchor--hidden',
  ]
    .filter(Boolean)
    .join(' ');
  const buttonClasses = [
    'ogabassey-chat-button',
    isLoading && 'ogabassey-chat-button--loading',
  ]
    .filter(Boolean)
    .join(' ');

  const activateChat = () => {
    if (ChatRuntime || isLoading) {
      return;
    }

    setIsLoading(true);
    setLoadFailed(false);
    const resolveChatWidget = loadChatWidget ?? loadDefaultChatWidget;

    void resolveChatWidget()
      .then((module) => {
        setChatRuntime(() => module.ChatWidget);
      })
      .catch(() => {
        setLoadFailed(true);
      })
      .finally(() => {
        setIsLoading(false);
      });
  };

  const openChatwoot = () => {
    pendingOpenPath.current = chatwootReady ? null : pathname;
    requestChatwootOpen();
  };

  const openFallback = useEffectEvent(activateChat);
  useEffect(() => {
    if (!pendingOpenPath.current) return;
    if (chatwootReady || pendingOpenPath.current !== pathname) {
      pendingOpenPath.current = null;
    } else if (!chatwootLauncherSuppressed) {
      pendingOpenPath.current = null;
      openFallback();
    }
  }, [chatwootLauncherSuppressed, chatwootReady, pathname]);

  return (
    <>
      {ChatRuntime ? (
        <div hidden={chatwootLauncherSuppressed || hideHolidayChat}>
          <ChatRuntime
            openOnMount
            holidayCampaignHref={holidayCampaignHref}
            holidayPhase={phase}
          />
        </div>
      ) : null}
      {/* Keep the SDK's closed bubble from replacing the hidden Santa button. */}
      {hideHolidayChat && useFestiveChatwootLauncher && (
        <StorefrontChatStyleLoader>
          <span hidden data-holiday-chatwoot-launcher="" />
        </StorefrontChatStyleLoader>
      )}
      {showLauncher && !hideHolidayChat ? (
        <StorefrontChatStyleLoader>
          <div
            className={anchorClasses}
            data-direct-support={hasSupportChat || undefined}
            data-holiday-chatwoot-launcher={
              useFestiveChatwootLauncher && !isCartOpen ? '' : undefined
            }
            data-mobile-offset={mobileOffset}
            {...CHAT_MOBILE_OFFSET_ATTRIBUTES}
          >
            {loadFailed ? (
              <p className="ogabassey-chat-load-error" role="status">
                Chat could not load. Try again.
              </p>
            ) : null}
            <div className="relative group">
              {campaignHref ? (
                <HolidayChatLink
                  href={campaignHref}
                  wishesOpen={phase === 'wishes'}
                />
              ) : null}
              <ChatLauncherButton
                ariaBusy={isLoading}
                ariaDisabled={isLoading}
                ariaExpanded={false}
                ariaHaspopup="dialog"
                className={buttonClasses}
                dataChatLoading={isLoading}
                isFestive={isSanta}
                isLoading={isLoading}
                label={campaignHref ? 'Ask a question' : 'Open AI chat assistant'}
                onClick={
                  useFestiveChatwootLauncher ? openChatwoot : activateChat
                }
              />
            </div>
          </div>
        </StorefrontChatStyleLoader>
      ) : null}
    </>
  );
}
