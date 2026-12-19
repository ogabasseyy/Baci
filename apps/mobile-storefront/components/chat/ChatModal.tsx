import Ionicons from '@react-native-vector-icons/ionicons';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import type { ReactNode, RefObject } from 'react';
import type { TextInputInstance } from 'react-native';
import {
  Keyboard,
  Modal,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { PatternedBackground } from '@/components/storefront/PatternedBackground';
import AppKeyboardContainer from '@/components/ui/AppKeyboardContainer';
import { useColorScheme } from '@/components/useColorScheme';
import Colors, { BRAND } from '@/constants/Colors';
import { SANTA_SAVINGS_PALETTE } from '@/constants/santa-savings-palette';
import { ChatHeader } from './ChatHeader';
import { ChatMessageRow } from './ChatMessageRow';
import { ChatSuggestionsRow } from './ChatSuggestionsRow';
import { CHAT_POWERED_BY_LABEL } from './constants';
import { styles } from './styles';
import { TypingIndicator } from './TypingIndicator';
import type { ChatMessage } from './types';

interface ChatModalProps {
  children?: ReactNode;
  onWriteLetter?: () => void;
  onBackToChat?: () => void;
  visible: boolean;
  santaMode: boolean;
  festive?: boolean;
  poweredByLabel?: string;
  letterMode?: boolean;
  composerDisabled?: boolean;
  supportRecovery?: ReactNode;
  composerAccessory?: ReactNode;
  supportActive?: boolean;
  messages: ChatMessage[];
  input: string;
  isLoading: boolean;
  flatListRef: RefObject<FlashListRef<ChatMessage> | null>;
  inputRef: RefObject<TextInputInstance | null>;
  onClose: () => void;
  onSend: (text: string) => void;
  onChangeInput: (text: string) => void;
  onSuggestionPress: (suggestion: string) => void;
  onScrollToBottom: () => void;
}

export function ChatModal({
  visible,
  onClose,
  ...contentProps
}: ChatModalProps) {
  const handleClose = () => {
    Keyboard.dismiss();
    onClose();
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={contentProps.onBackToChat ?? handleClose}
    >
      <SafeAreaProvider style={styles.modalContainer}>
        <ChatModalContent {...contentProps} onClose={handleClose} />
      </SafeAreaProvider>
    </Modal>
  );
}

function ChatModalContent({
  children,
  onWriteLetter,
  onBackToChat,
  santaMode,
  festive = false,
  poweredByLabel = CHAT_POWERED_BY_LABEL,
  letterMode = false,
  composerDisabled = false,
  supportRecovery,
  supportActive,
  composerAccessory,
  messages,
  input,
  isLoading,
  flatListRef,
  inputRef,
  onClose,
  onSend,
  onChangeInput,
  onSuggestionPress,
  onScrollToBottom,
}: Omit<ChatModalProps, 'visible'>) {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? 'light'];
  const insets = useSafeAreaInsets();
  const showSanta = festive || santaMode || letterMode;
  const santaBackground = letterMode
    ? SANTA_SAVINGS_PALETTE.surface
    : '#FFF5F5';
  const santaAccent = letterMode
    ? SANTA_SAVINGS_PALETTE.background
    : BRAND.primary;

  const renderMessage = ({ item }: { item: ChatMessage }) => (
    <ChatMessageRow
      item={item}
      onWriteLetter={onWriteLetter}
      festive={showSanta}
      santaMode={santaMode}
      colors={colors}
    />
  );

  return (
    <View
      style={[
        styles.modalContainer,
        {
          backgroundColor: santaMode ? santaBackground : colors.background,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}
    >
      <ChatHeader
        showSanta={showSanta}
        onWriteLetter={onWriteLetter}
        onBackToChat={onBackToChat}
        santaMode={santaMode}
        santaAccent={santaAccent}
        onClose={onClose}
      />
      <AppKeyboardContainer style={styles.messagesWrapper} enabled={true}>
        {children ?? (
          <>
            <View style={{ flex: 1, position: 'relative' }}>
              <PatternedBackground
                backgroundColor={
                  santaMode ? santaBackground : colors.background
                }
                isDark={colorScheme === 'dark'}
              />

              <FlashList
                ref={flatListRef}
                data={messages}
                extraData={!!onWriteLetter}
                renderItem={renderMessage}
                keyExtractor={(item) => item.id}
                contentContainerStyle={[
                  styles.messagesList,
                  { backgroundColor: 'transparent' },
                ]}
                showsVerticalScrollIndicator={false}
                onContentSizeChange={onScrollToBottom}
                ListFooterComponent={
                  isLoading ? (
                    <View style={styles.loadingContainer}>
                      <View
                        style={[
                          styles.loadingBubble,
                          {
                            backgroundColor: colors.card,
                            borderColor: colors.border,
                          },
                        ]}
                      >
                        <TypingIndicator festive={showSanta} />
                      </View>
                    </View>
                  ) : null
                }
              />
            </View>

            <View
              style={[
                styles.inputContainer,
                {
                  backgroundColor: santaMode
                    ? santaBackground
                    : colors.background,
                  borderTopColor: colors.border,
                  paddingBottom: insets.bottom > 0 ? insets.bottom : 12,
                },
              ]}
              testID="chat-input-container"
            >
              {supportRecovery}
              {letterMode ? (
                composerAccessory
              ) : supportActive || santaMode ? null : (
                <ChatSuggestionsRow
                  colors={colors}
                  isLoading={isLoading}
                  messagesCount={messages.length}
                  onSuggestionPress={onSuggestionPress}
                />
              )}
              {!composerDisabled ? (
                <View style={styles.inputRow}>
                  <TextInput
                    ref={inputRef}
                    style={[
                      styles.input,
                      {
                        backgroundColor: colors.card,
                        borderColor: santaMode
                          ? BRAND.primaryLight
                          : colors.border,
                        color: colors.text,
                      },
                    ]}
                    placeholder={
                      santaMode
                        ? 'Tell Santa your wish...'
                        : 'Type your message...'
                    }
                    placeholderTextColor={colors.placeholder}
                    value={input}
                    onChangeText={onChangeInput}
                    onSubmitEditing={() => onSend(input)}
                    returnKeyType="send"
                    editable={!isLoading}
                    multiline={false}
                    accessibilityLabel="Chat message input"
                  />
                  <Pressable
                    style={[
                      styles.sendButton,
                      {
                        backgroundColor: santaMode
                          ? santaAccent
                          : BRAND.primary,
                        opacity: !input.trim() || isLoading ? 0.5 : 1,
                      },
                    ]}
                    onPress={() => onSend(input)}
                    disabled={!input.trim() || isLoading}
                    accessibilityRole="button"
                    accessibilityLabel="Send message"
                  >
                    <Ionicons
                      name={santaMode ? 'gift' : 'send'}
                      size={18}
                      color="#FFFFFF"
                    />
                  </Pressable>
                </View>
              ) : null}
              {!showSanta ? (
                <Text
                  style={[styles.poweredBy, { color: colors.textSecondary }]}
                >
                  {poweredByLabel}
                </Text>
              ) : null}
            </View>
          </>
        )}
      </AppKeyboardContainer>
    </View>
  );
}
