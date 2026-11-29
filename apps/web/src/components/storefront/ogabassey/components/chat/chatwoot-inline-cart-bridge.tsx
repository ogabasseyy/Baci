'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { checkOxygenStorefrontAvailability } from '@/components/storefront/ogabassey/pages/checkout/check-oxygen-storefront-availability';
import { isOxygenStorefrontStagingEnabled } from '@/config/oxygen-storefront-staging';
import { useCartSafe } from '@/hooks/cart';
import { useMerchantSafe } from '@/hooks/merchant';
import { useChatwootInlineCartBridge } from '@/hooks/use-chatwoot-inline-cart-bridge';
import { joinRouteBasePath } from '@/lib/routes';
import { productWeightToKg } from '@/lib/shipping/product-weight-to-kg';
import { ChatwootOrdersPanel } from './chatwoot-orders-panel';
import { ChatwootOxygenCard } from './chatwoot-oxygen-card';
import { ChatwootSignInPanel } from './chatwoot-sign-in-panel';
import { createEkaetteBankLookup } from './ekaette-bank-lookup';
import { createEkaetteCheckoutTurnLookup } from './ekaette-checkout-turn';
import { createEkaetteDeliveryLookup } from './ekaette-delivery-lookup';

type Props = {
  storeSlug: string;
  widgetOrigin: string;
  checkoutEnabled?: boolean;
  oxygenHostedOrigins?: readonly string[];
  oxygenSelfieOrigins?: readonly string[];
};

/** Optional adapter for an already-mounted, trusted Chatwoot widget. */
export function ChatwootInlineCartBridge({
  storeSlug,
  widgetOrigin,
  checkoutEnabled = false,
  oxygenHostedOrigins,
  oxygenSelfieOrigins,
}: Props) {
  const merchant = useMerchantSafe();
  const cart = useCartSafe();
  const latestCart = useRef(cart);
  useLayoutEffect(() => {
    latestCart.current = cart;
  }, [cart]);
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [applicationPath, setApplicationPath] = useState<string | null>(null);
  const [remoteOxygenMerchantId, setRemoteOxygenMerchantId] = useState<
    string | null
  >(null);
  const [handoffOxygenMerchantId, setHandoffOxygenMerchantId] = useState<
    string | null
  >(null);
  const inlineEnabled = checkoutEnabled;
  const basePath = merchant?.basePath;
  const activeSlug = merchant?.merchant?.slug;
  const merchantId = merchant?.merchant?.id;
  const merchantOxygenSetting =
    merchant?.merchant?.feature_settings?.oxygen_enabled;
  useEffect(() => {
    if (
      !checkoutEnabled ||
      !merchantId ||
      activeSlug !== storeSlug ||
      isOxygenStorefrontStagingEnabled() ||
      merchantOxygenSetting === false
    ) {
      return;
    }
    let cancelled = false;
    void checkOxygenStorefrontAvailability(merchantId).then((available) => {
      if (!cancelled) {
        setRemoteOxygenMerchantId(available ? merchantId : null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeSlug, checkoutEnabled, merchantId, merchantOxygenSetting, storeSlug]);
  const canOpenOxygen =
    checkoutEnabled &&
    (isOxygenStorefrontStagingEnabled() ||
      (Boolean(merchantId) &&
        activeSlug === storeSlug &&
        merchantOxygenSetting !== false));
  const oxygenEnabled =
    canOpenOxygen &&
    (isOxygenStorefrontStagingEnabled() ||
      remoteOxygenMerchantId === merchantId ||
      handoffOxygenMerchantId === merchantId);
  useChatwootInlineCartBridge(
    storeSlug,
    widgetOrigin,
    checkoutEnabled,
    canOpenOxygen
      ? (path) => {
          if (merchantId) setHandoffOxygenMerchantId(merchantId);
          setApplicationPath(path);
        }
      : undefined,
    checkoutEnabled ? () => setSignInOpen(true) : undefined,
    oxygenEnabled
  );
  useEffect(() => {
    if (!inlineEnabled || activeSlug !== storeSlug || basePath === undefined)
      return;
    const delivery = createEkaetteDeliveryLookup(() => {
      const current = latestCart.current;
      const ref = current?.sharedCartRef;
      if (!merchantId || !current || current.merchantSlug !== storeSlug || !ref || !current.cart.length)
        return null;
      const toCm = (value: unknown, unit?: string) => {
        if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
          return undefined;
        if (unit === 'mm') return value / 10;
        if (unit === 'm') return value * 100;
        if (unit === 'in') return value * 2.54;
        return value;
      };
      return {
        key: `${ref.cartId}:${ref.version}`,
        merchantId,
        subtotal: current.subtotal,
        phone: merchant?.merchant?.phone || undefined,
        items: current.cart.map((item) => {
          const dims = item.dimensions;
          const unit = dims?.unit;
          const length = toCm(dims?.length, unit);
          const width = toCm(dims?.width, unit);
          const height = toCm(dims?.height, unit);
          const rawCode = (item as { commodity_code?: unknown }).commodity_code;
          const hsCode = typeof rawCode === 'string' ? rawCode.trim() : '';
          return {
            name: item.name,
            quantity: item.quantity,
            weight: productWeightToKg(item.weight_value, item.weight_unit) ?? 1,
            value: item.negotiatedPrice ?? item.price,
            ...(length && width && height ? { length, width, height } : {}),
            ...(hsCode ? { hsCode } : {}),
          };
        }),
      };
    }, storeSlug);
    const bank = createEkaetteBankLookup(storeSlug);
    const turn = createEkaetteCheckoutTurnLookup(storeSlug);
    let active = true;
    const openTool = (event: MessageEvent) => {
      if (event.origin !== widgetOrigin) return;
      const frame = document.getElementById('chatwoot_live_chat_widget');
      const holder = document.getElementById('cw-widget-holder');
      if (
        !(frame instanceof HTMLIFrameElement) ||
        !holder?.contains(frame) ||
        !frame.contentWindow ||
        event.source !== frame.contentWindow ||
        frame.inert
      ) return;
      const target = frame.contentWindow;
      void delivery.receive(event.data, (result) => {
        if (active && document.getElementById('chatwoot_live_chat_widget') === frame && !frame.inert)
          target.postMessage(`baci-ekaette-delivery-result:${JSON.stringify(result)}`, widgetOrigin);
      });
      void bank.receive(event.data, (result) => {
        if (active && document.getElementById('chatwoot_live_chat_widget') === frame && !frame.inert) {
          target.postMessage(`baci-ekaette-bank-result:${JSON.stringify(result)}`, widgetOrigin);
          if (result.status === 'auth_required') setSignInOpen(true);
        }
      });
      void turn.receive(event.data, (result) => {
        if (active && document.getElementById('chatwoot_live_chat_widget') === frame && !frame.inert)
          target.postMessage(`baci-ekaette-checkout-turn-result:${JSON.stringify(result)}`, widgetOrigin);
      });
      if (event.data === 'baci-ekaette-checkout-sign-in') setSignInOpen(true);
      if (event.data === 'baci-ekaette-open-orders') setOrdersOpen(true);
      if (
        typeof event.data === 'string' &&
        event.data.startsWith('baci-ekaette-copy-text:') &&
        event.data.length <= 256
      ) {
        try {
          const parsed = JSON.parse(
            event.data.slice('baci-ekaette-copy-text:'.length)
          ) as { requestId?: unknown; text?: unknown };
          const requestId =
            typeof parsed.requestId === 'string' ? parsed.requestId : '';
          const text =
            typeof parsed.text === 'string' && parsed.text.length <= 64
              ? parsed.text
              : '';
          if (requestId && text) {
            void (async () => {
              let ok = false;
              try {
                if (navigator.clipboard?.writeText) {
                  await navigator.clipboard.writeText(text);
                  ok = true;
                }
              } catch {
                ok = false;
              }
              if (!ok) {
                try {
                  const el = document.createElement('textarea');
                  el.value = text;
                  el.setAttribute('readonly', '');
                  el.style.position = 'fixed';
                  el.style.opacity = '0';
                  document.body.appendChild(el);
                  el.select();
                  ok = document.execCommand('copy');
                  document.body.removeChild(el);
                } catch {
                  ok = false;
                }
              }
              if (
                active &&
                document.getElementById('chatwoot_live_chat_widget') === frame &&
                !frame.inert
              ) {
                target.postMessage(
                  `baci-ekaette-copy-result:${JSON.stringify({ requestId, ok })}`,
                  widgetOrigin
                );
              }
            })();
          }
        } catch {
          // Ignore malformed copy payloads
        }
      }
      if (event.data === 'baci-ekaette-open-repairs') {
        window.location.assign(joinRouteBasePath(basePath, '/repairs'));
      }
    };
    window.addEventListener('message', openTool);
    return () => {
      active = false;
      delivery.close();
      bank.close();
      turn.close();
      window.removeEventListener('message', openTool);
    };
  }, [activeSlug, basePath, inlineEnabled, merchantId, storeSlug, widgetOrigin]);

  if (!inlineEnabled) return null;
  return (
    <>
      {signInOpen && (
        <ChatwootSignInPanel
          storeSlug={storeSlug}
          onClose={() => setSignInOpen(false)}
          onSuccess={() => {
            const frame = document.getElementById('chatwoot_live_chat_widget');
            if (frame instanceof HTMLIFrameElement) {
              frame.contentWindow?.postMessage('baci-ekaette-checkout-signed-in', widgetOrigin);
            }
          }}
        />
      )}
      {oxygenEnabled && applicationPath && (
        <ChatwootOxygenCard
          key={applicationPath}
          orderId={applicationPath.split('/').at(-1) ?? ''}
          storeSlug={storeSlug}
          hostedOrigins={oxygenHostedOrigins}
          selfieOrigins={oxygenSelfieOrigins}
          onCloseCard={() => setApplicationPath(null)}
          onCompleted={({ orderId, orderNumber }) => {
            const frame = document.getElementById('chatwoot_live_chat_widget');
            const holder = document.getElementById('cw-widget-holder');
            if (
              frame instanceof HTMLIFrameElement &&
              holder?.contains(frame) &&
              frame.contentWindow
            ) {
              frame.contentWindow.postMessage(
                `baci-ekaette-oxygen-completed:${JSON.stringify({
                  orderId,
                  ...(orderNumber ? { orderNumber } : {}),
                })}`,
                widgetOrigin
              );
            }
          }}
        />
      )}
      {ordersOpen && (
        <ChatwootOrdersPanel
          storeSlug={storeSlug}
          oxygenEnabled={oxygenEnabled}
          onClose={() => setOrdersOpen(false)}
          onContinueApplication={(orderId) => {
            if (!oxygenEnabled) return;
            setOrdersOpen(false);
            setApplicationPath(`/payments/oxygen/${orderId}`);
          }}
        />
      )}
    </>
  );
}
