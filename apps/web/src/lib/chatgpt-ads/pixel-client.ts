'use client';

// Owns the browser-only Pixel queue; keep window-backed tracking behind this client boundary.

import { isAnalyticsAllowed } from '@/lib/analytics-consent';

type PixelQueue = ((...args: unknown[]) => void) & { q?: unknown[][] };
type PixelWindow = Window & { oaiq?: PixelQueue };
export function chatgptQueue(): PixelQueue | undefined {
  if (typeof window === 'undefined') return undefined;
  const target = window as PixelWindow;
  if (!target.oaiq) {
    const pending: unknown[][] = [];
    target.oaiq = Object.assign(
      (...args: unknown[]) => {
        pending.push(args);
      },
      { q: pending }
    );
  }
  return target.oaiq;
}
export function setChatgptMeasurementConsent(allowed: boolean): void {
  chatgptQueue()?.('consent', allowed);
}
const CHATGPT_PIXEL_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export function isValidChatgptPixelId(pixelId: string): boolean {
  return CHATGPT_PIXEL_ID_PATTERN.test(pixelId);
}

export function initializeChatgptPixel(
  pixelId: string,
  allowed: boolean
): void {
  if (!isValidChatgptPixelId(pixelId)) return;
  const pixel = chatgptQueue();
  pixel?.('consent', allowed);
  pixel?.('init', { pixelId });
}
export function measureChatgptPage(pixelId: string): void {
  if (!isValidChatgptPixelId(pixelId) || !isAnalyticsAllowed()) return;
  chatgptQueue()?.('measureSingle', pixelId, 'page_viewed', {
    type: 'contents',
  });
}
