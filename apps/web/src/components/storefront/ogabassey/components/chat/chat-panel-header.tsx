'use client';

import { Sparkles, X } from 'lucide-react';
import Image from 'next/image';
import type { RefObject } from 'react';

interface ChatPanelHeaderProps {
  assistantName?: string;
  closeButtonRef: RefObject<HTMLButtonElement | null>;
  isSanta: boolean;
  merchantName?: string;
  onClose: () => void;
  panelId: string;
  storefrontSlug?: string;
}

export function ChatPanelHeader({
  assistantName,
  closeButtonRef,
  isSanta,
  merchantName,
  onClose,
  panelId,
  storefrontSlug,
}: ChatPanelHeaderProps) {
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
            className="size-9 object-contain rounded-full border-2 border-store-primary/40"
          />
        ) : (
          <Sparkles size={24} className="text-store-primary" />
        )}
        <div>
          <h3
            id={`${panelId}-title`}
            className="text-base font-semibold flex items-center gap-1"
          >
            {isSanta ? (
              <>
                Santa AI <span className="text-xs ml-1">{'\u{1F384}'}</span>
              </>
            ) : (
              titleText
            )}
          </h3>
          <p
            className={`text-xs ${isSanta ? 'text-store-primary-text/90' : 'text-store-background-text/70'}`}
          >
            Shopping assistant
          </p>
        </div>
      </div>
      <button
        type="button"
        ref={closeButtonRef}
        onClick={onClose}
        className={`relative z-10 min-h-11 min-w-11 p-2 rounded-full ${isSanta ? 'hover:bg-store-primary/80' : 'hover:bg-store-background-text/5'} transition-colors`}
        aria-label="Close chat"
      >
        <X size={20} />
      </button>
    </div>
  );
}
