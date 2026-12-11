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
import { ChatMessageRow } from './ChatMessageRow';
import { ChatSuggestionsRow } from './ChatSuggestionsRow';
import { CHAT_POWERED_BY_LABEL } from './constants';
import { SantaAvatar } from './SantaAvatar';
import { styles } from './styles';
import { TypingIndicator } from './TypingIndicator';
import type { ChatMessage } from './types';

interface ChatModalProps {
  visible: boolean;
  santaMode: boolean;
  poweredByLabel?: string;
  letterMode?: boolean;
  composerDisabled?: boolean;
  composerAccessory?: ReactNode;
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
      onRequestClose={handleClose}
    >
      <SafeAreaProvider style={styles.modalContainer}>
        <ChatModalContent {...contentProps} onClose={handleClose} />
      </SafeAreaProvider>
    </Modal>
  );
}

function ChatModalContent({
  santaMode,
  poweredByLabel = CHAT_POWERED_BY_LABEL,
  letterMode = false,
  composerDisabled = false,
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
  const santaBackground = letterMode
    ? SANTA_SAVINGS_PALETTE.surface
    : '#FFF5F5';
  const santaAccent = letterMode
    ? SANTA_SAVINGS_PALETTE.background
    : BRAND.primary;

  const renderMessage = ({ item }: { item: ChatMessage }) => {
    return <ChatMessageRow item={item} santaMode={santaMode} colors={colors} />;
  };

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
      <View
        style={[
          styles.header,
          {
            backgroundColor: santaMode ? santaAccent : colors.card,
            borderBottomColor: colors.border,
            paddingTop: insets.top + 12,
          },
        ]}
      >
        <View style={styles.headerLeft}>
          <View
            style={[
              styles.headerAvatar,
              {
                backgroundColor: santaMode ? 'transparent' : colors.muted,
              },
            ]}
          >
            {santaMode ? (
              <SantaAvatar
                size={styles.headerAvatar.width}
                testID="santa-head-header"
              />
            ) : (
              <Text style={styles.headerAvatarEmoji}>✨</Text>
            )}
          </View>
          <View>
            <Text
              style={[
                styles.headerTitle,
                { color: santaMode ? '#FFFFFF' : colors.text },
              ]}
            >
              {letterMode ? 'Santa' : santaMode ? 'Santa AI' : 'Ogabassey AI'}
            </Text>
            <Text
              style={[
                styles.headerSubtitle,
                {
                  color: santaMode
                    ? 'rgba(255,255,255,0.7)'
                    : colors.textSecondary,
                },
              ]}
            >
              {letterMode ? poweredByLabel : 'Online'}
            </Text>
          </View>
        </View>
        <Pressable
          style={[
            styles.closeButton,
            {
              backgroundColor: santaMode
                ? 'rgba(255,255,255,0.2)'
                : colors.muted,
            },
          ]}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close chat"
        >
          <Ionicons
            name="close"
            size={20}
            color={santaMode ? '#FFFFFF' : colors.text}
          />
        </Pressable>
      </View>

      <AppKeyboardContainer style={styles.messagesWrapper} enabled={true}>
        <View style={{ flex: 1, position: 'relative' }}>
          <PatternedBackground
            backgroundColor={santaMode ? santaBackground : colors.background}
            isDark={colorScheme === 'dark'}
          />

          <FlashList
            ref={flatListRef}
            data={messages}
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
                    <TypingIndicator />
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
              backgroundColor: santaMode ? santaBackground : colors.background,
              borderTopColor: colors.border,
              paddingBottom: insets.bottom > 0 ? insets.bottom : 12,
            },
          ]}
          testID="chat-input-container"
        >
          {letterMode ? (
            composerAccessory
          ) : (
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
                    borderColor: santaMode ? BRAND.primaryLight : colors.border,
                    color: colors.text,
                  },
                ]}
                placeholder={
                  santaMode ? 'Tell Santa your wish...' : 'Type your message...'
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
                    backgroundColor: santaMode ? santaAccent : BRAND.primary,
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
          {!letterMode ? (
            <Text style={[styles.poweredBy, { color: colors.textSecondary }]}>
              {poweredByLabel}
            </Text>
          ) : null}
        </View>
      </AppKeyboardContainer>
    </View>
  );
}
