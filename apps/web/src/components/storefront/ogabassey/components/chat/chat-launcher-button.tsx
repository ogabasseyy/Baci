import { Sparkles, X } from 'lucide-react';
import Image from 'next/image';

export function ChatLauncherButton({
  className,
  isFestive,
  isOpen = false,
  isLoading = false,
  label,
  onClick,
}: {
  className: string;
  isFestive: boolean;
  isOpen?: boolean;
  isLoading?: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      disabled={isLoading}
      onClick={onClick}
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
            className="object-contain drop-shadow-xl transition-all hover:brightness-110"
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
