import { Fragment } from 'react';
import { Alert, Keyboard, Linking, Pressable, Text, View } from 'react-native';
import { BRAND } from '@/constants/Colors';
import { SANTA_SAVINGS_PALETTE } from '@/constants/santa-savings-palette';
import { isVerifiedChatSource } from '@/lib/is-verified-chat-source';
import { ChatProductCards } from './ChatProductCards';
import { SantaAvatar } from './SantaAvatar';
import { styles } from './styles';
import type { ChatMessage } from './types';

interface ChatMessageTheme {
  border: string;
  card: string;
  muted: string;
  text: string;
}

interface ChatMessageRowProps {
  item: ChatMessage;
  onWriteLetter?: () => void;
  festive?: boolean;
  santaMode: boolean;
  colors: ChatMessageTheme;
}

function canOpenAssistantLink(value: string, source: boolean): boolean {
  if (source && isVerifiedChatSource(value)) return true;
  try {
    // First-party search links carry the shopper's query in the URL.
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.port &&
      !url.username &&
      !url.password &&
      url.hostname === 'ogabassey.com'
    );
  } catch {
    return false;
  }
}

function assistantMessageText(
  text: string,
  verifiedSources?: readonly string[]
) {
  const parts = text.split(/(https?:\/\/[^\s<>"']+)/gi);
  return parts.map((part, index) => {
    let parentheses = 0;
    let brackets = 0;
    for (const character of part) {
      if (character === '(') parentheses++;
      if (character === ')') parentheses--;
      if (character === '[') brackets++;
      if (character === ']') brackets--;
    }
    let end = part.length;
    while (end > 0) {
      const last = part[end - 1];
      if (/[.,!?;:]/.test(last)) end--;
      else if (last === ')' && parentheses < 0) {
        parentheses++;
        end--;
      } else if (last === ']' && brackets < 0) {
        brackets++;
        end--;
      } else break;
    }
    // Punctuation can be part of an exact, verified URL path.
    const url = verifiedSources?.includes(part) ? part : part.slice(0, end);
    const source = verifiedSources?.includes(url) === true;
    if (!canOpenAssistantLink(url, source)) return part;
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: Message text is immutable.
      <Fragment key={`${index}:${part}`}>
        <Text
          accessibilityRole="link"
          onPress={() => {
            void Linking.openURL(url).catch(() =>
              Alert.alert('Couldn’t open link', 'Please try again.')
            );
          }}
          style={{ textDecorationLine: 'underline' }}
        >
          {url}
        </Text>
        {part.slice(url.length)}
      </Fragment>
    );
  });
}

export function ChatMessageRow({
  item,
  onWriteLetter,
  santaMode,
  festive = santaMode,
  colors,
}: ChatMessageRowProps) {
  const isUser = item.role === 'user';

  return (
    <View
      style={[
        styles.messageContainer,
        isUser ? styles.userMessageContainer : styles.aiMessageContainer,
      ]}
    >
      {!isUser && (
        <View
          accessible={false}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
          style={[
            styles.avatar,
            { backgroundColor: festive ? 'transparent' : colors.muted },
          ]}
        >
          {festive ? (
            <SantaAvatar
              size={styles.avatar.width}
              testID="santa-head-avatar"
            />
          ) : (
            <Text style={styles.avatarEmoji}>✨</Text>
          )}
        </View>
      )}
      <View
        style={[
          styles.messageBubble,
          isUser
            ? [styles.userBubble, { backgroundColor: BRAND.primary }]
            : [
                styles.aiBubble,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                },
              ],
        ]}
      >
        <Text
          style={[
            styles.messageText,
            { color: isUser ? '#FFFFFF' : colors.text },
          ]}
        >
          {isUser
            ? item.text
            : assistantMessageText(item.text, item.verifiedSources)}
        </Text>
        {!isUser && festive && !santaMode && item.santaHelp && onWriteLetter ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Write my letter"
            accessibilityHint="Opens the letter writer and guide"
            style={{
              marginTop: 12,
              minHeight: 44,
              paddingHorizontal: 14,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 12,
              backgroundColor: SANTA_SAVINGS_PALETTE.highlight,
            }}
            onPress={() => {
              Keyboard.dismiss();
              onWriteLetter();
            }}
          >
            <Text style={{ color: '#ffffff', fontWeight: '700', fontSize: 15 }}>
              Write my letter
            </Text>
          </Pressable>
        ) : null}
        {!isUser && !santaMode && item.events?.length ? (
          <ChatProductCards events={item.events} colors={colors} />
        ) : null}
      </View>
    </View>
  );
}
