import { Sparkles, X } from 'lucide-react';
import type { RefObject } from 'react';
import { AfricanSantaLauncherIcon } from './african-santa-launcher-icon';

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
          <AfricanSantaLauncherIcon className="pointer-events-none h-full w-full scale-[1.47] object-contain drop-shadow-xl transition-all hover:brightness-110" />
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

export function WishBubble(){return (
<div className="absolute bottom-[90%] right-[85%] mr-[-20px] mb-[-10px] w-32 bg-store-background px-4 py-3 rounded-2xl rounded-tr-none shadow-xl border-2 border-store-primary/10 transform transition-[transform,opacity] duration-300 animate-in fade-in slide-in-from-bottom-4">
            <p className="text-sm font-bold text-store-background-text text-center leading-tight">
              Make a wish! {'\u2728'}
            </p>
            <div className="absolute -bottom-2 -right-1 size-3 bg-store-background rounded-full border-r border-b border-store-primary/10" />
            <div className="absolute -bottom-4 -right-3 size-2 bg-store-background/90 rounded-full border border-store-primary/10" />
          </div>
);}
