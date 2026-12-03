import Ionicons from '@react-native-vector-icons/ionicons';
import type { UIMessage } from 'ai';
import { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { RADIUS, SPACING } from '@/constants/theme';
import { useMerchantAgentChat } from '@/hooks/agent/useMerchantAgentChat';
import { useBranches } from '@/hooks/useBranches';
import { useBranchScope } from '@/hooks/useBranchScope';
import { useTheme } from '@/hooks/useTheme';
import { useAgentStore } from '@/stores/agent-store';
import { AgentChatComposer } from './AgentChatComposer';
import { AgentMessageBubble } from './AgentMessageBubble';
import { getQuickPromptsForScreen } from './agent-quick-prompts';

export interface MerchantAgentSheetSessionProps {
  merchantId: string;
  userId: string;
  scopeKey: string;
  onDismiss: () => void;
}

export function MerchantAgentSheetSession({
  merchantId,
  userId,
  scopeKey,
  onDismiss,
}: MerchantAgentSheetSessionProps) {
  const { colors } = useTheme();
  const listRef = useRef<FlatList<UIMessage>>(null);
  const screenContext = useAgentStore((s) => s.screenContext);
  const attachedPhoto = useAgentStore((s) => s.attachedPhoto);
  const setAttachedPhoto = useAgentStore((s) => s.setAttachedPhoto);
  const pendingPrompt = useAgentStore((s) => s.pendingPrompt);

  const { branchId } = useBranchScope();
  const { data: branches } = useBranches();
  const branchName = branchId
    ? (branches?.find((b) => b.id === branchId)?.name ?? null)
    : null;

  const chat = useMerchantAgentChat({
    merchantId,
    userId,
    scopeKey,
    branchId,
    branchName,
  });
  const quickPrompts = getQuickPromptsForScreen(screenContext?.screen);

  useEffect(() => {
    if (!pendingPrompt) return;
    const consumed = useAgentStore.getState().consumePendingPrompt();
    if (consumed) {
      void chat.sendPrompt(consumed);
    }
  }, [pendingPrompt, chat.sendPrompt]);

  const handleQuickPrompt = (prompt: string) => {
    void chat.sendPrompt(prompt);
  };

  return (
    <View style={styles.sheetBody}>
      <View
        style={[styles.grabHandle, { backgroundColor: colors.border }]}
        testID="agent-sheet-handle"
      />

      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <View style={styles.headerLead}>
          <View
            style={[
              styles.headerBadge,
              { backgroundColor: colors.primaryLight },
            ]}
          >
            <Ionicons color={colors.primary} name="sparkles" size={16} />
          </View>
          <View style={styles.headerTitles}>
            <Text style={[styles.headerTitle, { color: colors.text }]}>
              Baci Assistant
            </Text>
            <Text style={[styles.headerSub, { color: colors.textSecondary }]}>
              {branchName ? `Branch: ${branchName}` : 'All locations'}
            </Text>
          </View>
        </View>
        <View style={styles.headerActions}>
          {chat.messages.length > 0 && (
            <Pressable
              accessibilityLabel="Clear conversation"
              accessibilityRole="button"
              onPress={chat.clearConversation}
              style={styles.headerBtn}
            >
              <Ionicons
                color={colors.textSecondary}
                name="trash-outline"
                size={18}
              />
            </Pressable>
          )}
          <Pressable
            accessibilityLabel="Close assistant"
            accessibilityRole="button"
            onPress={onDismiss}
            style={styles.headerBtn}
          >
            <Ionicons color={colors.text} name="close" size={20} />
          </Pressable>
        </View>
      </View>

      {chat.error && (
        <View
          style={[styles.errorBanner, { backgroundColor: colors.errorLight }]}
        >
          <Text style={[styles.errorText, { color: colors.error }]}>
            {chat.error}
          </Text>
        </View>
      )}

      <FlatList
        ref={listRef}
        contentContainerStyle={styles.listContent}
        data={chat.messages}
        keyExtractor={(item) => item.id}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => {
          if (chat.messages.length > 0) {
            listRef.current?.scrollToEnd({ animated: true });
          }
        }}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <Text style={[styles.emptyTitle, { color: colors.text }]}>
              What can I help with?
            </Text>
            <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
              Ask a question, tap a quick prompt, or attach a photo to list a
              product.
            </Text>
            <View style={styles.quickRow}>
              {quickPrompts.map((qp) => (
                <Pressable
                  key={qp.id}
                  accessibilityRole="button"
                  onPress={() => handleQuickPrompt(qp.prompt)}
                  style={[
                    styles.quickChip,
                    {
                      backgroundColor: colors.primaryLight,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text style={[styles.quickText, { color: colors.primary }]}>
                    {qp.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        }
        renderItem={({ item, index }) => (
          <AgentMessageBubble
            attachedPhoto={chat.getOriginatingPhotoForMessage(index)}
            merchantId={merchantId}
            message={item}
            onDismissSheet={onDismiss}
            onQuickPrompt={handleQuickPrompt}
          />
        )}
        ListFooterComponent={
          chat.isBusy ? (
            <View
              style={[
                styles.thinkingRow,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}
              testID="agent-thinking-indicator"
            >
              <ActivityIndicator color={colors.primary} size="small" />
              <Text
                style={[styles.thinkingText, { color: colors.textSecondary }]}
              >
                {chat.status === 'submitted'
                  ? 'Checking your store...'
                  : 'Updating response...'}
              </Text>
            </View>
          ) : undefined
        }
      />

      <AgentChatComposer
        attachedPhoto={attachedPhoto}
        autoFocus={!pendingPrompt && chat.messages.length === 0}
        isBusy={chat.isBusy}
        onAttachPhoto={setAttachedPhoto}
        onSend={chat.sendPrompt}
        onStop={chat.stop}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  sheetBody: { flex: 1 },
  grabHandle: {
    alignSelf: 'center',
    borderRadius: RADIUS.full,
    height: 4,
    marginBottom: 6,
    marginTop: 10,
    width: 36,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingBottom: SPACING.sm,
    borderBottomWidth: 1,
  },
  headerLead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  headerBadge: {
    width: 30,
    height: 30,
    borderRadius: RADIUS.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitles: { gap: 2 },
  headerTitle: { fontSize: 16, fontWeight: '700' },
  headerSub: { fontSize: 12 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerBtn: { padding: 6 },
  errorBanner: { paddingHorizontal: SPACING.md, paddingVertical: 8 },
  errorText: { fontSize: 12, fontWeight: '600' },
  listContent: { padding: SPACING.md, flexGrow: 1 },
  emptyWrap: { paddingVertical: SPACING.md, gap: SPACING.sm },
  emptyTitle: { fontSize: 17, fontWeight: '700' },
  emptySub: { fontSize: 13 },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.xs },
  quickChip: {
    borderRadius: RADIUS.full,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
  },
  quickText: { fontSize: 13, fontWeight: '600' },
  thinkingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    alignSelf: 'flex-start',
    marginTop: 4,
  },
  thinkingText: { fontSize: 13, fontWeight: '500' },
});
