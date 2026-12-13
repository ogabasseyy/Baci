import Ionicons from '@react-native-vector-icons/ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  RADIUS,
  SPACING,
  type ThemeColors,
  TYPOGRAPHY,
} from '@/constants/theme';
import { formatInboxTime } from '@/lib/merchant-inbox-format';
import type { InboxConversation } from '@/schemas/merchant-inbox';

interface ThreadContextBannerProps {
  colors: ThemeColors;
  refererPath?: string;
  priorChats: InboxConversation[];
  onOpenChat: (conversationId: number) => void;
}

/**
 * Surfaces storefront page context (where the customer messaged from) and any
 * previous conversations by the same contact so merchants never fly blind.
 */
export function ThreadContextBanner({
  colors,
  refererPath,
  priorChats,
  onOpenChat,
}: ThreadContextBannerProps) {
  const [expanded, setExpanded] = useState(false);

  if (!refererPath && priorChats.length === 0) return null;

  return (
    <View
      style={[
        styles.wrap,
        { backgroundColor: colors.card, borderBottomColor: colors.border },
      ]}
    >
      <View style={styles.topRow}>
        {refererPath ? (
          <View style={styles.contextItem}>
            <Ionicons color={colors.textMuted} name="globe-outline" size={14} />
            <Text
              numberOfLines={1}
              style={[styles.contextText, { color: colors.textSecondary }]}
            >
              Viewing {refererPath}
            </Text>
          </View>
        ) : null}
        {priorChats.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setExpanded((prev) => !prev)}
            style={[
              styles.historyChip,
              {
                backgroundColor: colors.primaryLight,
                borderColor: colors.primary,
              },
            ]}
          >
            <Ionicons color={colors.primary} name="time-outline" size={14} />
            <Text style={[styles.historyChipText, { color: colors.primary }]}>
              {priorChats.length} previous{' '}
              {priorChats.length === 1 ? 'chat' : 'chats'}
            </Text>
            <Ionicons
              color={colors.primary}
              name={expanded ? 'chevron-up' : 'chevron-down'}
              size={14}
            />
          </Pressable>
        ) : null}
      </View>

      {expanded && priorChats.length > 0 ? (
        <View style={styles.list}>
          {priorChats.map((chat) => (
            <Pressable
              accessibilityRole="button"
              key={chat.id}
              onPress={() => onOpenChat(chat.id)}
              style={[
                styles.priorRow,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                },
              ]}
            >
              <View style={styles.priorMain}>
                <Text
                  numberOfLines={1}
                  style={[styles.priorPreview, { color: colors.text }]}
                >
                  {chat.lastMessage?.text || `Conversation #${chat.id}`}
                </Text>
                <Text style={[styles.priorMeta, { color: colors.textMuted }]}>
                  {chat.status} · {formatInboxTime(chat.lastActivityAt)}
                </Text>
              </View>
              <Ionicons
                color={colors.textMuted}
                name="chevron-forward"
                size={16}
              />
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  contextItem: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    minWidth: 0,
  },
  contextText: { flex: 1, fontSize: TYPOGRAPHY.size.sm },
  historyChip: {
    alignItems: 'center',
    borderRadius: RADIUS.full,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: SPACING.sm + 2,
    paddingVertical: 4,
  },
  historyChipText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.size.xs + 1,
  },
  list: { gap: SPACING.xs + 2, marginTop: SPACING.sm },
  priorMain: { flex: 1, minWidth: 0 },
  priorMeta: { fontSize: TYPOGRAPHY.size.xs + 1, marginTop: 2 },
  priorPreview: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.size.sm,
  },
  priorRow: {
    alignItems: 'center',
    borderRadius: RADIUS.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
  },
  topRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: SPACING.sm,
    justifyContent: 'space-between',
  },
  wrap: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
  },
});
