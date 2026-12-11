import { jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { ChatModal } from './ChatModal';
import { ChatWidget } from './ChatWidget';
import { FAB_SIZE } from './constants';
import type { ChatMessage } from './types';
import { useChat } from './use-chat';

const mockUsePathname = jest.fn(() => '/quiz');
const mockOpenChat = jest.fn();
let mockChatMode: 'assistant' | 'wish' | 'savings-question';
let mockIsChatOpen = false;
let mockGestureEnabled = false;

jest.mock('react-native-gesture-handler', () => {
  const { View } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return {
    GestureDetector: ({ children }: { children?: ReactNode }) => (
      <View>{children}</View>
    ),
  };
});

jest.mock('@react-native-vector-icons/ionicons', () => 'Ionicons');
jest.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Medium: 'medium' },
  impactAsync: jest.fn(),
}));
jest.mock('expo-router', () => ({
  usePathname: jest.fn(() => mockUsePathname()),
}));
jest.mock('react-native-reanimated', () => {
  const { View } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    default: { View },
    useAnimatedStyle: jest.fn(() => ({})),
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: jest.fn(() => ({
    bottom: 0,
    left: 0,
    right: 0,
    top: 0,
  })),
}));
jest.mock('zustand/react/shallow', () => ({
  useShallow: (selector: unknown) => selector,
}));
jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: jest.fn(() => 'light'),
}));
jest.mock('@/constants/Colors', () => ({
  __esModule: true,
  BRAND: { primary: '#ff0000' },
  default: {
    light: {
      card: '#fff',
      border: '#000',
      text: '#000',
      textSecondary: '#666',
    },
  },
}));
jest.mock('@/constants/layout', () => ({
  getChatWidgetBottomOffset: jest.fn((offset: number) => offset),
}));
jest.mock('@/lib/optional-gesture-handler', () => ({
  getOptionalGestureHandlerRuntime: jest.fn(() => ({
    GestureDetector: ({ children }: { children?: ReactNode }) => children,
  })),
}));
jest.mock('@/lib/config', () => ({ CONFIG: { MERCHANT_SLUG: 'ogabassey' } }));
jest.mock('@/stores/ui-store', () => ({
  useUIStore: jest.fn((selector: (state: unknown) => unknown) =>
    selector({
      closeChat: jest.fn(),
      dismissChat: jest.fn(),
      isChatDismissed: false,
      isChatOpen: mockIsChatOpen,
      chatMode: mockChatMode,
      openChat: mockOpenChat,
      resetChatDismissal: jest.fn(),
    })
  ),
}));
jest.mock('./ChatModal', () => ({ ChatModal: jest.fn(() => null) }));
// The real hidden-route list, so a route dropped from it fails here.
jest.mock('./constants', () => ({
  EDGE_MARGIN: 16,
  isChatHiddenRoute:
    jest.requireActual<typeof import('./constants')>('./constants')
      .isChatHiddenRoute,
}));
jest.mock('./styles', () => ({
  styles: new Proxy({}, { get: () => ({}) }),
}));
jest.mock('./use-chat', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react');
  return {
    useChat: jest.fn(() => {
      const [messages, setMessages] = useState<ChatMessage[]>([]);
      return {
        flatListRef: { current: null },
        handleSend: (text: string) =>
          setMessages([
            { id: text, role: 'user', text, timestamp: new Date() },
          ]),
        handleSuggestionPress: jest.fn(),
        input: '',
        inputRef: { current: null },
        isLoading: false,
        messages,
        scrollToBottom: jest.fn(),
        setInput: jest.fn(),
      };
    }),
  };
});
jest.mock('./use-draggable-fab', () => ({
  useDraggableFab: jest.fn(() => ({
    composedGesture: mockGestureEnabled ? {} : null,
    isDragging: false,
    isOnRight: true,
    isOverDismissZone: false,
    translateX: { value: 0 },
    translateY: { value: 0 },
  })),
}));
jest.mock('./use-proactive-nudge', () => ({
  useProactiveNudge: jest.fn(() => ({
    dismissNudge: jest.fn(),
    nudgeFadeAnim: { value: 0 },
    proactiveMsg: null,
  })),
}));

describe('ChatWidget route visibility', () => {
  it('returns null on the quiz route', () => {
    mockUsePathname.mockReturnValue('/quiz');

    const { toJSON } = render(<ChatWidget />);

    expect(toJSON()).toBeNull();
  });

  it('returns null on the Wallet PIN screen, where the PIN pad sits', () => {
    mockUsePathname.mockReturnValue('/settings/wallet-pin');

    const { toJSON } = render(<ChatWidget />);

    expect(toJSON()).toBeNull();
  });

  it.each([
    '/wallet',
    '/wallet/savings/start',
    '/wallet/manage-cards',
  ])('returns null on the wallet (%s), where it covered the amounts', (path) => {
    mockUsePathname.mockReturnValue(path);

    const { toJSON } = render(<ChatWidget />);

    expect(toJSON()).toBeNull();
  });

  it('still shows on the rest of Settings', () => {
    mockUsePathname.mockReturnValue('/settings');

    const { toJSON } = render(<ChatWidget />);

    expect(toJSON()).not.toBeNull();
  });
});

describe('Ogabassey holiday chat', () => {
  const chatProps = () => {
    const props = jest.mocked(ChatModal).mock.lastCall?.[0];
    if (!props) throw new Error('Chat modal did not render');
    return props;
  };

  beforeEach(() => {
    jest.useFakeTimers();
    mockUsePathname.mockReturnValue('/santa');
    mockChatMode = 'assistant';
    mockIsChatOpen = false;
    mockGestureEnabled = false;
    mockOpenChat.mockClear();
  });

  afterEach(() => jest.useRealTimers());

  it.each([false, true])('opens festive enquiries (gesture: %s)', (gesture) => {
    mockGestureEnabled = gesture;
    jest.setSystemTime(new Date('2026-11-30T22:59:59Z'));
    const early = render(<ChatWidget />);
    expect(screen.queryByTestId('santa-head-fab')).toBeNull();
    early.unmount();

    jest.setSystemTime(new Date('2026-11-30T23:00:00Z'));
    render(<ChatWidget />);
    expect(screen.getByTestId('santa-head-fab')).toHaveStyle({
      width: FAB_SIZE,
      height: FAB_SIZE,
    });
    const launcher = screen.getByRole('button', {
      name: /open chat assistant/i,
    });
    expect(chatProps()).toMatchObject({ santaMode: false, festive: true });
    expect(launcher.props.accessibilityHint).toBe(
      'Ask a question. Santa starts taking wishes on December 25.'
    );
    fireEvent(launcher, gesture ? 'accessibilityTap' : 'press');
    expect(mockOpenChat).toHaveBeenCalledWith();
    expect(useChat).toHaveBeenLastCalledWith(false);
  });

  it('keeps the festive launcher available for ordinary enquiries when wishes are open', () => {
    jest.setSystemTime(new Date('2026-12-24T23:00:00Z'));
    const { rerender } = render(<ChatWidget />);
    expect(useChat).toHaveBeenLastCalledWith(false);
    expect(screen.getByTestId('santa-head-fab')).toBeTruthy();
    fireEvent.press(
      screen.getByRole('button', { name: /open chat assistant/i })
    );
    expect(mockOpenChat).toHaveBeenCalledWith();

    mockChatMode = 'wish';
    rerender(<ChatWidget />);
    expect(useChat).toHaveBeenLastCalledWith(true);
  });

  it('starts with fresh history when switching between enquiry and wish endpoints', () => {
    jest.setSystemTime(new Date('2026-12-24T23:00:00Z'));
    mockIsChatOpen = true;
    const { rerender } = render(<ChatWidget />);
    act(() => chatProps().onSend('Ordinary enquiry'));
    expect(chatProps().messages[0]?.text).toBe('Ordinary enquiry');

    mockChatMode = 'wish';
    rerender(<ChatWidget />);
    expect(chatProps()).toMatchObject({ santaMode: true, messages: [] });
    act(() => chatProps().onSend('Christmas wish'));
    expect(chatProps().messages[0]?.text).toBe('Christmas wish');

    mockChatMode = 'assistant';
    rerender(<ChatWidget />);
    expect(chatProps()).toMatchObject({ santaMode: false, messages: [] });
  });

  it('clears the wish history when a mounted chat reaches the end of the wish window', () => {
    jest.setSystemTime(new Date('2026-12-31T22:59:59Z'));
    mockIsChatOpen = true;
    mockChatMode = 'wish';
    render(<ChatWidget />);
    act(() => chatProps().onSend('Christmas wish'));
    expect(chatProps()).toMatchObject({
      santaMode: true,
      messages: [{ text: 'Christmas wish' }],
    });

    act(() => jest.advanceTimersByTime(1_000));

    expect(chatProps()).toMatchObject({ santaMode: false, messages: [] });
  });

  it('opens ordinary chat for a Savings enquiry without putting its FAB on Wallet screens', () => {
    jest.setSystemTime(new Date('2026-12-24T23:00:00Z'));
    mockUsePathname.mockReturnValue('/wallet/savings/santa');
    mockIsChatOpen = true;
    mockChatMode = 'savings-question';
    const modal = jest.mocked(ChatModal);
    modal.mockClear();

    const { rerender } = render(<ChatWidget />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(modal.mock.calls.at(-1)?.[0]).toMatchObject({
      visible: true,
      santaMode: false,
    });

    modal.mockClear();
    mockUsePathname.mockReturnValue('/wallet/savings/start');
    rerender(<ChatWidget />);
    expect(modal).not.toHaveBeenCalled();
  });
});

it.each([
  '/oxygen-checkout',
  '/oxygen-checkout/selfie',
])('hides the assistant throughout Oxygen checkout: %s', (path) => {
  mockUsePathname.mockReturnValue(path);
  expect(render(<ChatWidget />).toJSON()).toBeNull();
});
