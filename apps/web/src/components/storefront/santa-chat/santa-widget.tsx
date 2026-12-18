'use client';

import Image from 'next/image';
import { useState } from 'react';
import { SantaChatDialog } from './santa-chat-dialog';

/**
 * Floating Santa Widget
 *
 * A festive floating button that opens the Santa chat experience.
 * Only displayed on the Ogabassey storefront.
 */
export function SantaWidget() {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      {/* Floating button */}
      {!isOpen && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="fixed bottom-6 right-6 z-50 size-16 flex items-center justify-center bg-transparent transition-all duration-300 hover:scale-110 animate-bounce"
          style={{ animationDuration: '2s' }}
          aria-label="Chat with Santa"
        >
          <Image
            src="/african-santa-head.svg"
            alt="Santa"
            width={64}
            height={64}
            className="pointer-events-none scale-[1.47] object-contain drop-shadow-lg"
            sizes="64px"
          />
        </button>
      )}

      {/* Chat dialog overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-end md:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Santa chat assistant"
        >
          {/* Backdrop */}
          <button
            type="button"
            aria-label="Dismiss Santa chat backdrop"
            tabIndex={-1}
            className="absolute inset-0 border-0 bg-black/30 p-0 backdrop-blur-xs"
            onClick={() => setIsOpen(false)}
          />

          {/* Chat window */}
          <div className="relative z-10 w-full h-dvh md:h-[600px] md:max-w-md shadow-2xl md:rounded-2xl overflow-hidden animate-in slide-in-from-bottom-4 duration-300">
            <SantaChatDialog onClose={() => setIsOpen(false)} />
          </div>
        </div>
      )}
    </>
  );
}
