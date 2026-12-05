import { create } from 'zustand';

type ChatMode = 'assistant' | 'wish' | 'savings-question';

export type NegotiationContext = {
  type: 'single' | 'total';
  itemId?: string;
  productName: string;
  currentPrice: number;
  brand?: string;
  isNegotiable?: boolean;
  productSlug?: string;
  variantId?: string;
  variantName?: string;
  variantAttributes?: Record<string, string>;
  condition?: string;
};

/**
 * UI Store - Manages global UI states like modals, chat visibility,
 * and ephemeral UI contexts.
 * 2026 Best Practice: Centralized UI state for cross-component triggers
 */
interface UIState {
  isChatOpen: boolean;
  chatInitialMessage: string | null;
  chatMode: ChatMode;
  isChatDismissed: boolean;
  openChat: (initialMessage?: string, mode?: ChatMode) => void;
  closeChat: () => void;
  clearChatInitialMessage: () => void;
  dismissChat: () => void;
  resetChatDismissal: () => void;

  // Negotiation Modal State
  isNegotiationModalOpen: boolean;
  negotiationContext: NegotiationContext | null;
  openNegotiation: (context: NegotiationContext) => void;
  closeNegotiation: () => void;
}

export const useUIStore = create<UIState>((set) => ({
  isChatOpen: false,
  chatInitialMessage: null,
  chatMode: 'assistant',
  isChatDismissed: false,
  openChat: (initialMessage, mode = 'assistant') =>
    set({
      isChatOpen: true,
      chatInitialMessage: initialMessage || null,
      chatMode: mode,
    }),
  closeChat: () =>
    set({
      isChatOpen: false,
      chatInitialMessage: null,
    }),
  clearChatInitialMessage: () => set({ chatInitialMessage: null }),
  dismissChat: () => set({ isChatDismissed: true }),
  resetChatDismissal: () => set({ isChatDismissed: false }),

  isNegotiationModalOpen: false,
  negotiationContext: null,
  openNegotiation: (context) =>
    set({
      isNegotiationModalOpen: true,
      negotiationContext: context,
    }),
  closeNegotiation: () =>
    set({
      isNegotiationModalOpen: false,
      negotiationContext: null,
    }),
}));
