import Ionicons from '@react-native-vector-icons/ionicons';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  RADIUS,
  SPACING,
  type ThemeColors,
  TYPOGRAPHY,
} from '@/constants/theme';
import type { InboxReplyStatus } from '@/hooks/useInboxReply';
import { INBOX_REPLY_MAX_LENGTH } from '@/schemas/merchant-inbox';

interface ReplyBoxProps {
  canSend: boolean;
  colors: ThemeColors;
  draft: string;
  onChangeDraft: (value: string) => void;
  onSend: () => void;
  status?: InboxReplyStatus;
}

export function ReplyBox({
  canSend,
  colors,
  draft,
  onChangeDraft,
  onSend,
}: ReplyBoxProps) {
  const nearLimit = draft.length > INBOX_REPLY_MAX_LENGTH - 200;

  return (
    <View
      style={[
        styles.wrap,
        { backgroundColor: colors.card, borderTopColor: colors.border },
      ]}
    >
      <View style={styles.row}>
        <TextInput
          accessibilityLabel="Reply"
          maxLength={INBOX_REPLY_MAX_LENGTH}
          multiline
          onChangeText={onChangeDraft}
          placeholder="Write a reply"
          placeholderTextColor={colors.textMuted}
          style={[
            styles.input,
            { backgroundColor: colors.inputBg, color: colors.text },
          ]}
          value={draft}
        />
        <Pressable
          accessibilityLabel="Send reply"
          accessibilityRole="button"
          accessibilityState={{ disabled: !canSend }}
          disabled={!canSend}
          onPress={onSend}
          style={[
            styles.send,
            { backgroundColor: canSend ? colors.primary : colors.border },
          ]}
        >
          <Ionicons color={colors.textOnPrimary} name="arrow-up" size={22} />
        </Pressable>
      </View>
      {nearLimit ? (
        <Text style={[styles.counter, { color: colors.textMuted }]}>
          {draft.length}/{INBOX_REPLY_MAX_LENGTH}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  counter: { fontSize: TYPOGRAPHY.size.xs, marginTop: 4, textAlign: 'right' },
  input: {
    borderRadius: RADIUS.xl,
    flex: 1,
    fontSize: TYPOGRAPHY.size.lg,
    maxHeight: 120,
    minHeight: SPACING.touchTarget,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md + 2,
    paddingBottom: SPACING.md,
  },
  row: { alignItems: 'flex-end', flexDirection: 'row', gap: SPACING.sm },
  send: {
    alignItems: 'center',
    borderRadius: RADIUS.full,
    height: SPACING.touchTarget,
    justifyContent: 'center',
    width: SPACING.touchTarget,
  },
  wrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm + 2,
  },
});
