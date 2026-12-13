import { Sparkles, X } from 'lucide-react';
import Image from 'next/image';
import type { RefObject } from 'react';

export function ChatLauncherButton({
  ariaBusy,
  ariaControls,
  ariaDisabled,
  ariaExpanded,
  ariaHaspopup,
  buttonRef,
  className,
  dataChatLoading,
  isFestive,
  isOpen = false,
  isLoading = false,
  label,
  onClick,
}: {
  ariaBusy?: boolean;
  ariaControls?: string;
  ariaDisabled?: boolean;
  ariaExpanded?: boolean;
  ariaHaspopup?: 'dialog';
  buttonRef?: RefObject<HTMLButtonElement | null>;
  className: string;
  dataChatLoading?: boolean;
  isFestive: boolean;
  isOpen?: boolean;
  isLoading?: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className={isFestive && !isOpen ? `${className} ogabassey-chat-button--santa` : className}
      aria-label={label}
      aria-busy={ariaBusy}
      aria-controls={ariaControls}
      aria-disabled={ariaDisabled}
      aria-expanded={ariaExpanded}
      aria-haspopup={ariaHaspopup}
      data-chat-loading={dataChatLoading ? 'true' : undefined}
      disabled={ariaDisabled === undefined ? isLoading : false}
      onClick={() => {
        if (isLoading || ariaDisabled) return;
        onClick();
      }}
    >
      {isOpen ? (
        <X size={28} aria-hidden="true" />
      ) : isFestive ? (
        <div className="relative h-full w-full">
          <Image
            src="/african-santa-head.svg"
            alt=""
            fill
            sizes="64px"
            className="pointer-events-none scale-[1.47] object-contain drop-shadow-xl transition-all hover:brightness-110"
          />
        </div>
      ) : (
        <>
          <Sparkles
            aria-hidden="true"
            size={28}
            className="drop-shadow-xs md:size-8"
            fill="currentColor"
            fillOpacity={0.1}
          />
          <span className="ogabassey-chat-badge">
            <span className="ogabassey-chat-badge__ping" />
            <span className="ogabassey-chat-badge__label">AI</span>
          </span>
        </>
      )}
    </button>
  );
}
