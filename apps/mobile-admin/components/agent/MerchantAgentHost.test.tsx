import '@testing-library/jest-dom/vitest';
import type { AgentScreenContext } from '@baci/shared/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface MockAgentState {
  isOpen: boolean;
  screenContext: AgentScreenContext | null;
  activeScopeKey: string | null;
  setOpen: (open: boolean) => void;
  setScreenContext: (context: AgentScreenContext | null) => void;
  setActiveScopeKey: (scopeKey: string | null) => void;
  reset: () => void;
}

const { mockPathname, mockSafeArea, mockStoreListeners, mockStoreRef } =
  vi.hoisted(() => {
    const listeners = new Set<() => void>();
    const notify = () => {
      for (const listener of listeners) {
        listener();
      }
    };

    const ref: { state: MockAgentState } = {
      state: {
        isOpen: false,
        screenContext: null,
        activeScopeKey: null,
        setOpen: (open: boolean) => {
          ref.state = { ...ref.state, isOpen: open };
          notify();
        },
        setScreenContext: (context: AgentScreenContext | null) => {
          ref.state = { ...ref.state, screenContext: context };
          notify();
        },
        setActiveScopeKey: (scopeKey: string | null) => {
          if (ref.state.activeScopeKey !== scopeKey) {
            ref.state = {
              ...ref.state,
              activeScopeKey: scopeKey,
              isOpen: false,
            };
            notify();
          }
        },
        reset: () => {
          ref.state = {
            ...ref.state,
            isOpen: false,
            screenContext: null,
            activeScopeKey: null,
          };
          notify();
        },
      },
    };

    return {
      mockPathname: { current: '/' },
      mockSafeArea: { bottom: 34 },
      mockStoreListeners: listeners,
      mockStoreRef: ref,
    };
  });

vi.mock('@/stores/agent-store', () => {
  const subscribe = (listener: () => void) => {
    mockStoreListeners.add(listener);
    return () => {
      mockStoreListeners.delete(listener);
    };
  };
  const useAgentStore = <T,>(selector: (state: MockAgentState) => T): T =>
    useSyncExternalStore(
      subscribe,
      () => selector(mockStoreRef.state),
      () => selector(mockStoreRef.state)
    );
  useAgentStore.getState = () => mockStoreRef.state;
  return { useAgentStore };
});

vi.mock('expo-router', () => ({
  usePathname: () => mockPathname.current,
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({
    top: 47,
    right: 0,
    bottom: mockSafeArea.bottom,
    left: 0,
  }),
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}));

vi.mock('@/hooks/useMerchant', () => ({
  useMerchant: () => ({ merchant: { id: 'merchant-1' } }),
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    isDark: false,
    colors: {
      background: '#ffffff',
      border: '#e5e7eb',
      card: '#ffffff',
      primary: '#4f46e5',
      primaryLight: '#eef2ff',
      text: '#111827',
      textOnPrimary: '#ffffff',
      textSecondary: '#6b7280',
    },
  }),
}));

vi.mock('@/components/ui/haptics', () => ({
  triggerLightHaptic: vi.fn(),
}));

vi.mock('@/components/ui/AppSheetModal', () => ({
  AppSheetModal: ({
    children,
    onClose,
    visible,
  }: {
    children: ReactNode;
    onClose: () => void;
    visible: boolean;
  }) =>
    visible ? (
      <div role="dialog" aria-label="Baci Assistant">
        <button onClick={onClose} type="button">
          Backdrop Close
        </button>
        {children}
      </div>
    ) : null,
}));

vi.mock('./MerchantAgentSheetSession', () => ({
  MerchantAgentSheetSession: ({
    onDismiss,
    scopeKey,
  }: {
    onDismiss: () => void;
    scopeKey: string;
  }) => (
    <div>
      <span>Session:{scopeKey}</span>
      <button onClick={onDismiss} type="button">
        Close Assistant
      </button>
    </div>
  ),
}));

import { MerchantAgentHost } from './MerchantAgentHost';

describe('MerchantAgentHost', () => {
  const originalFlag = process.env.EXPO_PUBLIC_ENABLE_MERCHANT_AGENT;

  beforeEach(() => {
    process.env.EXPO_PUBLIC_ENABLE_MERCHANT_AGENT = 'true';
    mockPathname.current = '/';
    mockSafeArea.bottom = 34;
    mockStoreRef.state.reset();
  });

  afterEach(() => {
    if (originalFlag === undefined) {
      delete process.env.EXPO_PUBLIC_ENABLE_MERCHANT_AGENT;
    } else {
      process.env.EXPO_PUBLIC_ENABLE_MERCHANT_AGENT = originalFlag;
    }
  });

  it('renders the floating search bar above the tab pill and opens AppSheetModal on tap', () => {
    mockStoreRef.state.setScreenContext({
      surface: 'mobile-admin',
      screen: 'home',
    });

    render(<MerchantAgentHost />);

    const bar = screen.getByRole('button', { name: 'Ask Baci Assistant' });
    expect(bar).toBeInTheDocument();
    expect(
      screen.getByText('Ask Baci about sales, orders, or stock...')
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(bar);

    expect(
      screen.getByRole('dialog', { name: 'Baci Assistant' })
    ).toBeInTheDocument();
    expect(screen.getByText('Session:merchant-1:user-1')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Ask Baci Assistant' })
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close Assistant' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Ask Baci Assistant' })
    ).toBeInTheDocument();
  });

  it('hides the floating search bar on scan and customize routes', () => {
    mockPathname.current = '/scan';
    render(<MerchantAgentHost />);

    expect(
      screen.queryByRole('button', { name: 'Ask Baci Assistant' })
    ).not.toBeInTheDocument();
  });

  it('returns nothing when the pilot feature flag is off', () => {
    process.env.EXPO_PUBLIC_ENABLE_MERCHANT_AGENT = 'false';
    render(<MerchantAgentHost />);

    expect(
      screen.queryByRole('button', { name: 'Ask Baci Assistant' })
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
