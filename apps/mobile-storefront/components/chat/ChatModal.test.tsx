import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ComponentProps, ReactNode, RefObject } from 'react';
import type { TextInputInstance } from 'react-native';
import {
  Modal,
  Platform,
  StyleSheet,
  Text,
  type ViewProps,
} from 'react-native';
import { ChatModal } from './ChatModal';
import type { ChatMessage } from './types';

type MockFlashListProps = {
  data: ChatMessage[];
  renderItem: (info: { item: ChatMessage }) => ReactNode;
  ListFooterComponent?: ReactNode;
};

const mockUseKeyboard = jest.fn(() => ({
  dismissKeyboard: jest.fn(),
  isKeyboardVisible: false,
  keyboardHeight: 0,
  withKeyboardDismiss: <T extends (...args: never[]) => unknown>(handler: T) =>
    handler,
}));
const mockUseSafeAreaInsets = jest.fn(() => ({
  bottom: 34,
  left: 0,
  right: 0,
  top: 0,
}));
const mockUseSafeAreaInsetsProviderState = jest.fn();

jest.mock('@shopify/flash-list', () => {
  const React = jest.requireActual('react') as typeof import('react');
  const { View } =
    jest.requireActual<typeof import('react-native')>('react-native');

  return {
    FlashList: ({
      data,
      renderItem,
      ListFooterComponent,
    }: MockFlashListProps) =>
      React.createElement(
        View,
        { testID: 'chat-message-list' },
        data.map((item) =>
          React.createElement(View, { key: item.id }, renderItem({ item }))
        ),
        ListFooterComponent
      ),
  };
});

jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: () => 'dark',
}));

jest.mock('@/components/storefront/GadgetPattern', () => ({
  GadgetPattern: 'GadgetPattern',
}));

jest.mock('@/hooks/use-keyboard', () => ({
  useKeyboard: () => mockUseKeyboard(),
}));

jest.mock('react-native-safe-area-context', () => {
  const React = jest.requireActual('react') as typeof import('react');
  const { View } =
    jest.requireActual<typeof import('react-native')>('react-native');
  const SafeAreaContext = React.createContext(false);

  return {
    SafeAreaProvider: ({
      children,
      ...props
    }: { children?: ReactNode } & ViewProps) => {
      return React.createElement(
        SafeAreaContext.Provider,
        { value: true },
        React.createElement(
          View,
          { ...props, testID: 'chat-safe-area-provider' },
          children
        )
      );
    },
    useSafeAreaInsets: () => {
      mockUseSafeAreaInsetsProviderState(React.useContext(SafeAreaContext));

      return mockUseSafeAreaInsets();
    },
  };
});

function renderChatModal(
  props: Partial<ComponentProps<typeof ChatModal>> = {}
) {
  const message: ChatMessage = {
    id: 'message-1',
    role: 'model',
    text: 'How can I help?',
    timestamp: new Date('2026-05-01T00:00:00.000Z'),
  };

  return render(
    <ChatModal
      visible={true}
      santaMode={false}
      messages={[message]}
      input=""
      isLoading={false}
      flatListRef={{ current: null }}
      inputRef={{ current: null } as RefObject<TextInputInstance | null>}
      onClose={jest.fn()}
      onSend={jest.fn()}
      onChangeInput={jest.fn()}
      onSuggestionPress={jest.fn()}
      onScrollToBottom={jest.fn()}
      {...props}
    />
  );
}

describe('ChatModal', () => {
  const originalPlatformOS = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseSafeAreaInsets.mockReturnValue({
      bottom: 34,
      left: 0,
      right: 0,
      top: 0,
    });
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: originalPlatformOS,
    });
    mockUseKeyboard.mockReturnValue({
      dismissKeyboard: jest.fn(),
      isKeyboardVisible: false,
      keyboardHeight: 0,
      withKeyboardDismiss: <T extends (...args: never[]) => unknown>(
        handler: T
      ) => handler,
    });
  });

  it('shows only the custom letter writer inside the keyboard container', () => {
    renderChatModal({ santaMode: true, children: <Text>Write a letter</Text> });
    expect(screen.getByText('Write a letter')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Chat message input')).toBeNull();
  });

  it('uses a full-screen modal so keyboard avoidance has the full viewport', () => {
    const { UNSAFE_getByType } = renderChatModal();

    expect(UNSAFE_getByType(Modal).props.presentationStyle).toBe('fullScreen');
    expect(screen.getByTestId('chat-safe-area-provider')).toBeOnTheScreen();
  });

  it('reads safe-area insets from content mounted under the modal provider', () => {
    renderChatModal();

    expect(mockUseSafeAreaInsetsProviderState).toHaveBeenCalledWith(true);
  });

  it('hides the letter composer while keeping the conversation and provided accessory visible', () => {
    renderChatModal({
      santaMode: true,
      letterMode: true,
      composerDisabled: true,
      composerAccessory: <Text>Check savings status</Text>,
      poweredByLabel: 'Powered by Ekaette',
      input: 'Saved draft',
    });

    expect(screen.getByText('How can I help?')).toBeOnTheScreen();
    expect(screen.getByText('Powered by Ekaette')).toBeOnTheScreen();
    expect(screen.getByText('Check savings status')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Chat message input')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send message' })).toBeNull();
    expect(
      screen.queryAllByRole('button', { name: /^Suggestion:/ })
    ).toHaveLength(0);
  });

  it('can send the staged draft in letter mode without showing starter suggestions', () => {
    const onSend = jest.fn();
    renderChatModal({
      santaMode: true,
      letterMode: true,
      input: 'My letter',
      onSend,
    });
    expect(screen.getByLabelText('Chat message input')).toHaveProp(
      'value',
      'My letter'
    );
    expect(
      screen.queryAllByRole('button', { name: /^Suggestion:/ })
    ).toHaveLength(0);
    fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
    expect(onSend).toHaveBeenCalledWith('My letter');
  });

  it('keeps the regular composer and starter suggestions', () => {
    renderChatModal({ composerAccessory: <Text>Check savings status</Text> });
    expect(screen.getByLabelText('Chat message input')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
    expect(
      screen.getAllByRole('button', { name: /^Suggestion:/ }).length
    ).toBeGreaterThan(0);
    expect(screen.queryByText('Check savings status')).toBeNull();
  });

  it('enables cross-platform keyboard avoiding protection on all platforms', () => {
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: 'ios',
    });
    const { rerender } = renderChatModal();
    expect(screen.getByTestId('keyboard-container')).toHaveProp(
      'enabled',
      true
    );

    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: 'android',
    });
    rerender(
      <ChatModal
        visible={true}
        santaMode={false}
        messages={[]}
        input=""
        isLoading={false}
        flatListRef={{ current: null }}
        inputRef={{ current: null } as RefObject<TextInputInstance | null>}
        onClose={jest.fn()}
        onSend={jest.fn()}
        onChangeInput={jest.fn()}
        onSuggestionPress={jest.fn()}
        onScrollToBottom={jest.fn()}
      />
    );
    expect(screen.getByTestId('keyboard-container')).toHaveProp(
      'enabled',
      true
    );
  });

  it('keeps input container spaced off the home safe area boundary when keyboard is closed', () => {
    renderChatModal();

    expect(
      StyleSheet.flatten(screen.getByTestId('chat-input-container').props.style)
    ).toMatchObject({
      paddingBottom: 34,
    });
    expect(screen.getByLabelText('Chat message input')).toBeOnTheScreen();
  });

  it('falls back to bottom padding when there is no bottom inset', () => {
    mockUseSafeAreaInsets.mockReturnValue({
      bottom: 0,
      left: 0,
      right: 0,
      top: 0,
    });
    renderChatModal();

    expect(
      StyleSheet.flatten(screen.getByTestId('chat-input-container').props.style)
    ).toMatchObject({
      paddingBottom: 12,
    });
  });

  it('names Santa above the Ekaette credit and keeps the shopping composer', () => {
    renderChatModal({ santaMode: false, festive: true, messages: [] });
    expect(screen.getByText('Santa')).toBeOnTheScreen();
    expect(screen.getByText('Powered by Ekaette')).toBeTruthy();
    expect(
      screen.getByPlaceholderText('Type your message...')
    ).toBeOnTheScreen();
    expect(screen.queryByText('Ogabassey AI')).toBeNull();

    const headerAvatar = screen.getByTestId('santa-head-header');
    expect(headerAvatar).toHaveProp('accessible', false);
    expect(headerAvatar).toHaveStyle({ width: 40, height: 40 });
  });
});
it('does not offer a second handover while the team owns the chat', () => {
  renderChatModal({ supportActive: true });
  expect(screen.queryByLabelText('Suggestion: Contact support')).toBeNull();
  expect(screen.getByLabelText('Chat message input')).toBeOnTheScreen();
});
