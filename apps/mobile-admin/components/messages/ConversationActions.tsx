import Ionicons from '@react-native-vector-icons/ionicons';
import { useLayoutEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import {
  ChoiceSheetModal,
  type ChoiceSheetOption,
} from '@/components/ui/ChoiceSheetModal';
import {
  RADIUS,
  SPACING,
  type ThemeColors,
  TYPOGRAPHY,
} from '@/constants/theme';
import { followUpOptions, formatFollowUp } from '@/lib/merchant-inbox-format';
import { isFollowUpDue } from '@/lib/merchant-inbox-sort';
import { UnsentInboxReplyError } from '@/lib/unsent-inbox-reply-error';
import type {
  InboxConversation,
  InboxPriority,
  InboxUpdate,
} from '@/schemas/merchant-inbox';
import { PRIORITY_LABEL } from './ConversationMeta';
import { TagSheet } from './TagSheet';

interface ConversationActionsProps {
  busy: boolean;
  colors: ThemeColors;
  conversation: InboxConversation;
  /** Rejects when the change could not be saved. */
  onUpdate: (update: InboxUpdate) => Promise<unknown>;
  /** Called after a chat is marked Done, so the screen can step back. */
  onDone: () => void;
}

type PriorityChoice = InboxPriority | 'none';

const PRIORITY_CHOICES: ChoiceSheetOption<PriorityChoice>[] = [
  { label: 'Urgent', value: 'urgent' },
  { label: 'High', value: 'high' },
  { label: 'Medium', value: 'medium' },
  { label: 'Low', value: 'low' },
  { label: 'No priority', value: 'none' },
];

/** Done, Follow up, Priority and Tags: the few things a busy owner needs. */
export function ConversationActions({
  busy,
  colors,
  conversation,
  onDone,
  onUpdate,
}: ConversationActionsProps) {
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const [tagsOpen, setTagsOpen] = useState(false);
  // Which pick-one sheet is open, with its options fixed at the moment it opened.
  const [picker, setPicker] = useState<{
    kind: 'followUp' | 'priority';
    options: ChoiceSheetOption<string>[];
  } | null>(null);
  const resolved = conversation.status === 'resolved';
  const followUp = !!conversation.followUp && !resolved;
  const tags = conversation.tags ?? [];

  const apply = async (update: InboxUpdate): Promise<boolean> => {
    try {
      await onUpdate(update);
      return active.current;
    } catch (error) {
      if (!active.current) return false;
      if (error instanceof UnsentInboxReplyError) {
        Alert.alert(
          'Reply still pending',
          'Check the unsent reply or remove it before marking this conversation Done.'
        );
        return false;
      }
      Alert.alert(
        'Could not save',
        conversation.id >= 4_000_000_000_000
          ? 'Refresh and read the latest messages before trying again.'
          : 'Check your connection and try again.'
      );
      return false;
    }
  };

  const toggleDone = async () => {
    const ok = await apply({ status: resolved ? 'open' : 'resolved' });
    if (ok && !resolved) onDone();
  };

  const openFollowUp = () => {
    setPicker({
      kind: 'followUp',
      options: [
        ...followUpOptions().map((o) => ({ label: o.label, value: o.iso })),
        ...(followUp ? [{ label: 'Clear follow-up', value: 'clear' }] : []),
      ],
    });
  };

  const openPriority = () => {
    setPicker({ kind: 'priority', options: PRIORITY_CHOICES });
  };

  const onPick = async (value: string) => {
    const kind = picker?.kind;
    setPicker(null);
    if (kind === 'followUp') {
      // The times were worked out when the sheet opened; one left open too
      // long may have passed since, which the server would refuse. They came
      // from this device's clock and are checked against the same clock, so a
      // clock that runs fast or slow does not turn a fresh choice away.
      if (value !== 'clear' && Date.parse(value) <= Date.now()) {
        Alert.alert('That time has passed', 'Choose a new follow-up time.');
        return;
      }
      await apply({ followUpAt: value === 'clear' ? null : value });
    } else if (kind === 'priority') {
      // Looked up in the typed list, so only a real priority is ever sent.
      const choice = PRIORITY_CHOICES.find((option) => option.value === value);
      if (!choice) return;
      await apply({ priority: choice.value === 'none' ? null : choice.value });
    }
  };

  const buttons = [
    {
      key: 'done',
      icon: resolved ? 'refresh-outline' : 'checkmark-done-outline',
      label: resolved ? 'Reopen' : 'Done',
      active: false,
      onPress: toggleDone,
    },
    {
      key: 'follow',
      icon: 'alarm-outline',
      label: followUp
        ? formatFollowUp(conversation.snoozedUntil, isFollowUpDue(conversation))
        : 'Follow up',
      active: followUp,
      onPress: async () => openFollowUp(),
    },
    {
      key: 'priority',
      icon: conversation.priority ? 'flag' : 'flag-outline',
      label: conversation.priority
        ? PRIORITY_LABEL[conversation.priority]
        : 'Priority',
      active: !!conversation.priority,
      onPress: async () => openPriority(),
    },
    {
      key: 'tags',
      icon: 'pricetag-outline',
      label: tags.length > 0 ? `Tags (${tags.length})` : 'Tags',
      active: tags.length > 0,
      onPress: async () => setTagsOpen(true),
    },
  ] as const;

  return (
    <>
      <ScrollView
        contentContainerStyle={styles.row}
        horizontal
        // With the reply keyboard open, the first tap would otherwise only
        // close it and never reach the button.
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        style={[styles.bar, { borderBottomColor: colors.border }]}
      >
        {buttons
          .filter(
            (button) =>
              conversation.id < 4_000_000_000_000 ||
              (!resolved && button.key === 'done')
          )
          .map((button) => (
            <Pressable
              accessibilityLabel={button.label}
              accessibilityRole="button"
              disabled={busy}
              key={button.key}
              onPress={() => {
                button.onPress();
              }}
              style={[
                styles.button,
                {
                  backgroundColor: button.active
                    ? colors.primaryLight
                    : colors.card,
                  borderColor: button.active ? colors.primary : colors.border,
                  opacity: busy ? 0.6 : 1,
                },
              ]}
            >
              <Ionicons
                color={button.active ? colors.primary : colors.textSecondary}
                name={button.icon}
                size={16}
              />
              <Text
                style={[
                  styles.label,
                  { color: button.active ? colors.primary : colors.text },
                ]}
              >
                {button.label}
              </Text>
            </Pressable>
          ))}
      </ScrollView>
      <ChoiceSheetModal
        colors={colors}
        message={
          picker?.kind === 'followUp'
            ? 'This chat comes back to the top when it is time.'
            : undefined
        }
        onClose={() => setPicker(null)}
        onSelect={(value) => {
          onPick(value);
        }}
        options={picker?.options ?? []}
        title={picker?.kind === 'priority' ? 'Priority' : 'Follow up'}
        visible={picker !== null}
      />
      <TagSheet
        busy={busy}
        colors={colors}
        onAdd={(name) => apply({ addTags: [name] })}
        onClose={() => setTagsOpen(false)}
        onRemove={(slug) => {
          apply({ removeTags: [slug] });
        }}
        selected={tags}
        visible={tagsOpen}
      />
    </>
  );
}

const styles = StyleSheet.create({
  bar: { borderBottomWidth: StyleSheet.hairlineWidth, flexGrow: 0 },
  button: {
    alignItems: 'center',
    borderRadius: RADIUS.full,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    minHeight: SPACING.touchTarget,
    paddingHorizontal: SPACING.md,
  },
  label: {
    fontFamily: TYPOGRAPHY.fontFamily.semiBold,
    fontSize: TYPOGRAPHY.size.md,
  },
  row: {
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
  },
});
