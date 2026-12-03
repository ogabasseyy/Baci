import type { AgentScreenContext } from '@baci/shared/contracts';
import { create } from 'zustand';

export interface AttachedAgentPhoto {
  uri: string;
  mediaType: string;
  dataUrl: string;
  fileName: string;
}

type PersistedHistoryClearer = () => void;
let persistedHistoryClearer: PersistedHistoryClearer | null = null;

/**
 * Registered by the mounted agent session so `useAgentStore.getState().reset()`
 * wipes MMKV persistence without pulling native `react-native-mmkv` into
 * non-agent unit tests (such as `auth-store.test.ts`).
 */
export function registerAgentStorageClearer(
  clearer: PersistedHistoryClearer
): void {
  persistedHistoryClearer = clearer;
}

interface AgentStoreState {
  isOpen: boolean;
  screenContext: AgentScreenContext | null;
  pendingPrompt: string | null;
  attachedPhoto: AttachedAgentPhoto | null;
  activeScopeKey: string | null;
  eligibleMerchantId: string | null;
  setOpen: (open: boolean) => void;
  openWithPrompt: (prompt: string) => void;
  consumePendingPrompt: () => string | null;
  setScreenContext: (context: AgentScreenContext | null) => void;
  setAttachedPhoto: (photo: AttachedAgentPhoto | null) => void;
  setActiveScopeKey: (scopeKey: string | null) => void;
  setEligibleMerchantId: (merchantId: string | null) => void;
  reset: () => void;
}

export const useAgentStore = create<AgentStoreState>((set, get) => ({
  isOpen: false,
  screenContext: null,
  pendingPrompt: null,
  attachedPhoto: null,
  activeScopeKey: null,
  eligibleMerchantId: null,

  setOpen: (open) => set({ isOpen: open }),

  openWithPrompt: (prompt) =>
    set({ isOpen: true, pendingPrompt: prompt.trim() || null }),

  consumePendingPrompt: () => {
    const current = get().pendingPrompt;
    if (current !== null) {
      set({ pendingPrompt: null });
    }
    return current;
  },

  setScreenContext: (context) => set({ screenContext: context }),

  setAttachedPhoto: (photo) => set({ attachedPhoto: photo }),

  setActiveScopeKey: (scopeKey) => {
    const prev = get().activeScopeKey;
    if (prev !== scopeKey) {
      set({
        activeScopeKey: scopeKey,
        isOpen: false,
        pendingPrompt: null,
        attachedPhoto: null,
        eligibleMerchantId: null,
      });
    }
  },

  setEligibleMerchantId: (merchantId) =>
    set({ eligibleMerchantId: merchantId }),

  reset: () => {
    if (persistedHistoryClearer) {
      persistedHistoryClearer();
    } else {
      void import('@/lib/agent-storage')
        .then((mod) => mod.clearPersistedAgentMessages())
        .catch(() => {
          // Non-fatal in non-native test environments without MMKV
        });
    }
    set({
      isOpen: false,
      screenContext: null,
      pendingPrompt: null,
      attachedPhoto: null,
      activeScopeKey: null,
      eligibleMerchantId: null,
    });
  },
}));
