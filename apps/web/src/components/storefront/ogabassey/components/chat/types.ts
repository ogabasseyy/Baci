import {
  Headphones,
  ShoppingBag,
  Truck,
  Wrench,
  Zap,
} from 'lucide-react';
import { createElement, type ReactElement } from 'react';
import { joinRouteBasePath } from '@/lib/routes';
import type { StorefrontAgentUiEvent } from '@/schemas/storefront-agent-ui-contract';

export interface SantaCartAction {
  productName: string;
  price: number;
  added: boolean;
}

export interface ChatSuggestion {
  label: string;
  icon: ReactElement;
  /**
   * When set, clicking the chip navigates to this storefront-relative path
   * (deep-link) instead of sending the label as a chat message.
   */
  href?: string;
}

/**
 * Resolves a suggestion chip's navigation target against the storefront base
 * path. Returns null for message-sending chips (no href). Kept pure so the
 * deep-link contract is unit-testable without the chat runtime.
 */
export function resolveSuggestionNavigationPath(
  suggestion: Pick<ChatSuggestion, 'href'>,
  basePath: string
): string | null {
  if (!suggestion.href) {
    return null;
  }

  return joinRouteBasePath(basePath, suggestion.href);
}

export interface ChatMessage {
  endsService?: boolean;
  supportOnly?: boolean;
  localGreeting?: true;
  role: 'user' | 'model';
  text: string;
  /** Server-attested tenant slug of the reply, when the server sent one. */
  merchantSlug?: string;
  /** Validated shopping context from this storefront’s last catalog reply. */
  shoppingState?: string;
  directChoice?: {id:string;name:string;slug:string;variantId:string};
  requestFailed?: true;
  /** Validated, temporary UI requested by server-owned commerce tool results. */
  uiEvents?: StorefrontAgentUiEvent[];
  /** Server-owned account UI, only accepted for the attested storefront. */
  orderAction?: 'orders';
  /**
   * @deprecated Use `santaActions` for new code. Kept only so older
   * Ogabassey chat message render paths can read previously shaped messages
   * during the multi-action migration.
   */
  santaAction?: SantaCartAction;
  /** All Santa cart actions parsed from one assistant response. */
  santaActions?: SantaCartAction[];
}

export const SUGGESTIONS: ChatSuggestion[] = [
  {
    label: 'Track my order',
    icon: createElement(Truck, { size: 14, className: 'text-red-600' }),
  },
  {
    label: 'Best gaming phones',
    icon: createElement(Zap, { size: 14, className: 'text-red-600' }),
  },
  {
    label: "I've sent my payment",
    icon: createElement(ShoppingBag, { size: 14, className: 'text-red-600' }),
  },
  {
    label: 'Repair quote',
    icon: createElement(Wrench, { size: 14, className: 'text-red-600' }),
    href: '/repairs',
  },
  {
    label: 'Contact support',
    icon: createElement(Headphones, { size: 14, className: 'text-red-600' }),
  },
];

export const DEFAULT_OGABASSEY_ASSISTANT_NAME = 'Ekaette';
export const DEFAULT_OGABASSEY_CHAT_GREETING =
  "Hi! I'm Ekaette, your Ogabassey gadget assistant. Looking for a phone, laptop, swap estimate, or Pay Small Small plan?";
export const DEFAULT_OGABASSEY_CHAT_ERROR_FALLBACK =
  'Looks like we hit a quick network hiccup. Please try sending that again, or reach our team on WhatsApp if you need urgent help.';
export const DEFAULT_SANTA_CHAT_GREETING =
  'Ho ho ho! How can Santa help you today?';
export const DEFAULT_SANTA_CHAT_ERROR_FALLBACK =
  "Ho ho ho! Santa's workshop is a bit busy right now. Please try again!";

export interface ChatCopyOptions {
  isSanta: boolean;
  storefrontSlug?: string;
  merchantName?: string;
  assistantName?: string;
  greeting?: string;
  errorFallback?: string;
}

export function resolveChatGreeting({
  isSanta,
  storefrontSlug,
  merchantName,
  assistantName,
  greeting,
}: ChatCopyOptions): string {
  if (isSanta) {
    return DEFAULT_SANTA_CHAT_GREETING;
  }
  const customGreeting = greeting?.trim();
  if (customGreeting) {
    return customGreeting;
  }
  const normalizedSlug = storefrontSlug?.trim().toLowerCase();
  const isOgabassey = !normalizedSlug || normalizedSlug === 'ogabassey';
  const customAssistantName = assistantName?.trim();
  const customMerchantName = merchantName?.trim();

  if (customAssistantName) {
    if (isOgabassey) {
      return `Hi! I'm ${customAssistantName}, your Ogabassey gadget assistant. Looking for a phone, laptop, swap estimate, or Pay Small Small plan?`;
    }
    return customMerchantName
      ? `Hi! I'm ${customAssistantName}, your ${customMerchantName} shopping assistant. How can I help you today?`
      : `Hi! I'm ${customAssistantName}, your shopping assistant. How can I help you today?`;
  }

  if (isOgabassey) {
    return DEFAULT_OGABASSEY_CHAT_GREETING;
  }

  return customMerchantName
    ? `Hi! Welcome to ${customMerchantName}. How can I help you find what you need today?`
    : 'Hi! How can I help you find what you need today?';
}

export function resolveChatErrorFallback({
  isSanta,
  errorFallback,
}: Pick<ChatCopyOptions, 'isSanta' | 'errorFallback'>): string {
  if (isSanta) {
    return DEFAULT_SANTA_CHAT_ERROR_FALLBACK;
  }
  return errorFallback?.trim() || DEFAULT_OGABASSEY_CHAT_ERROR_FALLBACK;
}

export const PROACTIVE_MESSAGES = [
  "Looking for a new phone? \u{1F4F1}",
  "Need help checking an IMEI? \u{1F50D}",
  "Want to see gaming laptops? \u{1F3AE}",
  "I can help you swap your device! \u{1F504}",
  "Searching for a specific spec? \u26A1",
  "Check out our daily deals! \u{1F3F7}\uFE0F",
  "Need a repair quote? \u{1F527}",
];
