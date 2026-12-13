import Ionicons from '@react-native-vector-icons/ionicons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  RADIUS,
  SPACING,
  type ThemeColors,
  TYPOGRAPHY,
} from '@/constants/theme';
import { formatInboxTime, inboxMessageText } from '@/lib/merchant-inbox-format';
import type { InboxMessage } from '@/schemas/merchant-inbox';

interface MessageBubbleProps {
  colors: ThemeColors;
  message: InboxMessage;
  onRetry?: (clientMessageId: string) => void;
  onDismiss?: (clientMessageId: string) => void;
}

/** Shopper on the left; store (blue) and the automatic assistant (gold) on the right. */
export function MessageBubble({
  colors,
  message,
  onRetry,
  onDismiss,
}: MessageBubbleProps) {
  if (message.sender === 'system') {
    return (
      <View style={styles.systemWrap}>
        <View
          style={[
            styles.systemPill,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <Ionicons
            color={colors.textMuted}
            name="information-circle-outline"
            size={14}
          />
          <Text style={[styles.system, { color: colors.textSecondary }]}>
            {inboxMessageText(message)}
          </Text>
        </View>
      </View>
    );
  }

  const isCustomer = message.sender === 'customer';
  const isAssistant = message.sender === 'assistant';
  const deliveryStatus = message.deliveryStatus;
  const isSending = deliveryStatus === 'sending';
  const isFailed =
    deliveryStatus === 'failed' || deliveryStatus === 'unconfirmed';
  const textColor =
    isCustomer || isAssistant ? colors.text : colors.textOnPrimary;
  const metaColor =
    isCustomer || isAssistant ? colors.textMuted : colors.textOnPrimary;
  const clientId = message.clientMessageId;

  return (
    <View style={styles.block}>
      <View
        style={[styles.row, isCustomer ? styles.rowStart : styles.rowEnd]}
        testID={`message-${message.sender}`}
      >
        <View
          style={[
            styles.bubble,
            isCustomer && [
              styles.customerCorner,
              { backgroundColor: colors.card, borderColor: colors.border },
              styles.bordered,
            ],
            isAssistant && [
              styles.ownCorner,
              { backgroundColor: colors.goldLight, borderColor: colors.gold },
              styles.bordered,
            ],
            message.sender === 'store' && [
              styles.ownCorner,
              { backgroundColor: colors.primary },
              isSending && styles.sendingBubble,
              isFailed && [styles.failedBorder, { borderColor: colors.error }],
            ],
          ]}
        >
          {isAssistant ? (
            <View style={styles.label}>
              <Ionicons color={colors.gold} name="sparkles" size={12} />
              <Text style={[styles.labelText, { color: colors.gold }]}>
                Assistant (automatic reply)
              </Text>
            </View>
          ) : null}
          <Text style={[styles.body, { color: textColor }]}>
            {inboxMessageText(message)}
          </Text>
          <View style={styles.metaRow}>
            {isSending ? (
              <Ionicons color={metaColor} name="time-outline" size={12} />
            ) : null}
            <Text style={[styles.time, { color: metaColor }]}>
              {message.sender === 'store' ? 'You · ' : ''}
              {isSending ? 'Sending…' : formatInboxTime(message.createdAt)}
            </Text>
          </View>
        </View>
      </View>
      {isFailed && clientId ? (
        <View style={styles.failedActions}>
          <Pressable
            accessibilityLabel="Retry sending"
            accessibilityRole="button"
            onPress={() => onRetry?.(clientId)}
            style={styles.failedActionButton}
          >
            <Ionicons color={colors.error} name="refresh-outline" size={14} />
            <Text style={[styles.failedActionText, { color: colors.error }]}>
              {deliveryStatus === 'unconfirmed'
                ? 'Could not confirm · Tap to check & retry'
                : 'Not sent · Tap to retry'}
            </Text>
          </Pressable>
          {onDismiss ? (
            <Pressable
              accessibilityLabel="Discard unsent message"
              accessibilityRole="button"
              onPress={() => onDismiss(clientId)}
              style={styles.failedActionButton}
            >
              <Text style={[styles.dismissText, { color: colors.textMuted }]}>
                Remove
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { marginVertical: 3 },
  bordered: { borderWidth: StyleSheet.hairlineWidth },
  body: { fontSize: TYPOGRAPHY.size.lg, lineHeight: 22 },
  bubble: {
    borderRadius: RADIUS.xl,
    maxWidth: '84%',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
  },
  customerCorner: { borderBottomLeftRadius: 6 },
  dismissText: { fontSize: TYPOGRAPHY.size.xs + 1 },
  failedActionButton: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
    paddingVertical: 4,
  },
  failedActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: SPACING.md,
    justifyContent: 'flex-end',
    marginTop: 2,
    paddingRight: 4,
  },
  failedActionText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.size.xs + 1,
  },
  failedBorder: { borderWidth: 1.5 },
  label: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
    marginBottom: 4,
  },
  labelText: {
    fontFamily: TYPOGRAPHY.fontFamily.semiBold,
    fontSize: TYPOGRAPHY.size.sm,
  },
  metaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
    justifyContent: 'flex-end',
    marginTop: 4,
    opacity: 0.78,
  },
  ownCorner: { borderBottomRightRadius: 6 },
  row: { flexDirection: 'row' },
  rowEnd: { justifyContent: 'flex-end' },
  rowStart: { justifyContent: 'flex-start' },
  sendingBubble: { opacity: 0.78 },
  system: {
    flexShrink: 1,
    fontSize: TYPOGRAPHY.size.sm,
    lineHeight: 18,
  },
  systemPill: {
    alignItems: 'center',
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 6,
    maxWidth: '90%',
    paddingHorizontal: SPACING.md,
    paddingVertical: 6,
  },
  systemWrap: { alignItems: 'center', marginVertical: SPACING.sm },
  time: {
    fontSize: TYPOGRAPHY.size.xs + 1,
    textAlign: 'right',
  },
});
