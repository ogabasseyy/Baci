'use client';

import { Headphones, ShoppingBag, Sparkles, X } from 'lucide-react';
import Image from 'next/image';
import type { RefObject } from 'react';

interface ChatPanelHeaderProps {
  assistantName?: string;
  closeButtonRef: RefObject<HTMLButtonElement | null>;
  isSanta: boolean;
  merchantName?: string;
  onCart?: () => void;
  onClose: () => void;
  onSupport?: () => void;
  panelId: string;
  storefrontSlug?: string;
}

export function ChatPanelHeader({
  assistantName,
  closeButtonRef,
  isSanta,
  merchantName,
  onCart,
  onClose,
  onSupport,
  panelId,
  storefrontSlug,
}: ChatPanelHeaderProps) {
  const actionHover = isSanta
    ? 'hover:bg-store-primary/80'
    : 'hover:bg-store-background-text/5';
  const normalizedSlug = storefrontSlug?.trim().toLowerCase();
  const isOgabassey = !normalizedSlug || normalizedSlug === 'ogabassey';
  const defaultTitle = isOgabassey
    ? 'Ogabassey AI'
    : merchantName?.trim()
      ? `${merchantName.trim()} AI`
      : 'Shopping Assistant';
  const titleText = assistantName?.trim() || defaultTitle;
  return (
    <div
      className={`relative flex items-center justify-between p-4 border-b ${
        isSanta
          ? 'bg-store-primary text-store-primary-text border-store-primary/50'
          : 'bg-store-background text-store-background-text border-store-border'
      }`}
    >
      {isSanta && (
        <div
          className="absolute inset-0 opacity-10 pointer-events-none"
          style={{
            backgroundImage:
              'radial-gradient(circle at 50% 120%, rgba(255, 255, 255, 0.4) 10%, transparent 80%)',
          }}
        />
      )}

      <div className="relative z-10 flex items-center gap-3">
        {isSanta ? (
          <Image
            src="/african-santa-head.svg"
            alt="Santa"
            width={36}
            height={36}
            className="size-9 scale-[1.47] object-contain"
          />
        ) : (
          <Sparkles size={24} className="text-store-primary" />
        )}
        <div>
          <h3
            id={`${panelId}-title`}
            className="text-base font-semibold flex items-center gap-1"
          >
            {isSanta ? 'Santa' : titleText}
          </h3>
          <p
            className={`text-xs ${isSanta ? 'text-store-primary-text/90' : 'text-store-background-text/70'}`}
          >
            {isSanta ? 'Powered by Ekaette' : 'Shopping assistant'}
          </p>
        </div>
      </div>
      {onCart && (
        <button
          type="button"
          className={`relative ml-auto grid size-11 place-items-center rounded-full ${actionHover} transition-colors`}
          aria-label="Review cart and checkout"
          onClick={onCart}
        >
          <ShoppingBag size={20} aria-hidden="true" />
        </button>
      )}
      {onSupport && (
        <button
          type="button"
          className={`relative grid size-11 place-items-center rounded-full ${actionHover} transition-colors`}
          aria-label="Open separate support chat"
          title="Open support chat"
          onClick={onSupport}
        >
          <Headphones size={20} aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        ref={closeButtonRef}
        onClick={onClose}
        className={`relative z-10 min-h-11 min-w-11 p-2 rounded-full ${actionHover} transition-colors`}
        aria-label="Close chat"
      >
        <X size={20} />
      </button>
    </div>
  );
}
