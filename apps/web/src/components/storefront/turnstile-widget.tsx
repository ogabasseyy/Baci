'use client';

import Script from 'next/script';
import { useEffect, useRef } from 'react';
import { getPublicTurnstileSiteKey } from '@/lib/turnstile-config';

type TurnstileWidgetId = string;

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      theme?: 'auto' | 'light' | 'dark';
      size?: 'normal' | 'compact' | 'flexible';
      callback: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    }
  ) => TurnstileWidgetId;
  reset: (widgetId: TurnstileWidgetId) => void;
  remove?: (widgetId: TurnstileWidgetId) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export interface TurnstileWidgetProps {
  action: string;
  onTokenChange: (token: string) => void;
  resetNonce?: number;
  theme?: 'auto' | 'light' | 'dark';
  size?: 'normal' | 'compact' | 'flexible';
  className?: string;
}

export function TurnstileWidget({
  action,
  onTokenChange,
  resetNonce = 0,
  theme = 'auto',
  size = 'normal',
  className,
}: TurnstileWidgetProps) {
  const siteKey = getPublicTurnstileSiteKey();
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<TurnstileWidgetId | null>(null);
  const onTokenChangeRef = useRef(onTokenChange);
  const lastResetNonceRef = useRef(resetNonce);

  onTokenChangeRef.current = onTokenChange;

  const mountWidget = () => {
    if (
      !siteKey ||
      !containerRef.current ||
      widgetIdRef.current !== null ||
      !window.turnstile
    ) {
      return;
    }
    widgetIdRef.current = window.turnstile.render(containerRef.current, {
      sitekey: siteKey,
      action,
      theme,
      size,
      callback: (token) => onTokenChangeRef.current(token),
      'expired-callback': () => onTokenChangeRef.current(''),
      'error-callback': () => onTokenChangeRef.current(''),
    });
  };

  useEffect(() => {
    if (!siteKey) return;
    if (
      window.turnstile &&
      widgetIdRef.current === null &&
      containerRef.current
    ) {
      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        action,
        theme,
        size,
        callback: (token) => onTokenChangeRef.current(token),
        'expired-callback': () => onTokenChangeRef.current(''),
        'error-callback': () => onTokenChangeRef.current(''),
      });
    }
    return () => {
      if (widgetIdRef.current !== null) {
        window.turnstile?.remove?.(widgetIdRef.current);
        widgetIdRef.current = null;
        onTokenChangeRef.current('');
      }
    };
  }, [action, siteKey, size, theme]);

  useEffect(() => {
    if (lastResetNonceRef.current === resetNonce) {
      return;
    }
    lastResetNonceRef.current = resetNonce;
    onTokenChangeRef.current('');
    if (widgetIdRef.current !== null) {
      window.turnstile?.reset(widgetIdRef.current);
    }
  }, [resetNonce]);

  if (!siteKey) {
    return null;
  }

  return (
    <>
      <Script
        src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        strategy="afterInteractive"
        onReady={mountWidget}
      />
      <div
        ref={containerRef}
        className={className}
        data-testid="turnstile-widget"
      />
    </>
  );
}
