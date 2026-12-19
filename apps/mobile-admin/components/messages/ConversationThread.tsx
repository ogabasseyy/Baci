import { FlashList } from '@shopify/flash-list';
import { router, Stack, useIsFocused, useNavigation } from 'expo-router';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { ConversationActions } from '@/components/messages/ConversationActions';
import { CustomerCard } from '@/components/messages/CustomerCard';
import { CustomerUnavailable } from '@/components/messages/CustomerUnavailable';
import { MessageBubble } from '@/components/messages/MessageBubble';
import { ReplyBox } from '@/components/messages/ReplyBox';
import { ThreadContextBanner } from '@/components/messages/ThreadContextBanner';
import { AppHeaderKeyboardContainer } from '@/components/ui/AppHeaderKeyboardContainer';
import { SPACING, TYPOGRAPHY } from '@/constants/theme';
import { useInboxCustomer } from '@/hooks/useInboxCustomer';
import { useInboxManage } from '@/hooks/useInboxManage';
import { useInboxPriorChats } from '@/hooks/useInboxPriorChats';
import { useInboxReply } from '@/hooks/useInboxReply';
import { useInboxThread } from '@/hooks/useInboxThread';
import { useTheme } from '@/hooks/useTheme';
import { inboxDisplayName } from '@/lib/merchant-inbox-format';
import { buildThreadRows, type ThreadRow } from '@/lib/merchant-inbox-rows';

export function ConversationThread({
  conversationId,
}: {
  conversationId: number;
}) {
  const isFocused = useIsFocused();
  const thread = useInboxThread(conversationId, { isFocused });
  return (
    <ThreadSession
      key={JSON.stringify([thread.merchantId, conversationId])}
      conversationId={conversationId}
      thread={thread}
    />
  );
}

function ThreadSession({
  conversationId,
  thread,
}: {
  conversationId: number;
  thread: ReturnType<typeof useInboxThread>;
}) {
  const { colors } = useTheme();
  const navigation = useNavigation();
  const { messages, conversation, refetch } = thread;
  const customer = useInboxCustomer({
    conversationId,
    merchantId: thread.merchantId,
  });
  const priorChats = useInboxPriorChats({
    conversationId,
    merchantId: thread.merchantId,
    contactId: conversation?.contactId,
  });
  const manage = useInboxManage({
    ownershipToken: thread.ownershipToken,
    conversationId,
    merchantId: thread.merchantId,
  });
  const reply = useInboxReply({
    conversationId,
    merchantId: thread.merchantId,
    ownershipToken: thread.ownershipToken,
    refreshThread: async () => {
      if (thread.refreshLatestPage) {
        return thread.refreshLatestPage({ forceFresh: true });
      }
      const result = await refetch();
      if (result.isError) throw result.error;
      return (result.data?.pages ?? []).flatMap((page) => page.messages);
    },
  });

  // Merge pending/failed optimistic replies without duplicating messages
  // already echoed back by the server.
  const serverClientIds = new Set(
    messages
      .filter((m) => m.sender === 'store')
      .map((m) => m.clientMessageId)
      .filter((id): id is string => Boolean(id))
  );
  const combinedMessages = [
    ...messages,
    ...reply.optimisticMessages.filter(
      (item) => !serverClientIds.has(item.clientMessageId)
    ),
  ];
  const latestId = messages.reduce((max, m) => Math.max(max, m.id), 0);
  const rows = buildThreadRows(combinedMessages);

  const loadEarlier = () => {
    if (thread.hasNextPage && !thread.isFetchingNextPage) {
      void thread.fetchNextPage();
    }
  };

  const renderOlderHeader = () => {
    if (thread.isFetchNextPageError) {
      return (
        <Pressable
          accessibilityRole="button"
          onPress={loadEarlier}
          style={styles.retry}
        >
          <Text style={{ color: colors.error }}>
            Could not load earlier messages · Tap to retry
          </Text>
        </Pressable>
      );
    }
    if (!thread.hasNextPage) return null;
    return (
      <Pressable
        accessibilityRole="button"
        disabled={thread.isFetchingNextPage}
        onPress={loadEarlier}
        style={styles.retry}
      >
        <Text style={{ color: colors.primary }}>
          {thread.isFetchingNextPage ? 'Loading…' : 'Load earlier messages'}
        </Text>
      </Pressable>
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen
        options={{
          title: conversation
            ? inboxDisplayName(conversation.customerName)
            : 'Conversation',
        }}
      />
      {thread.isLoading ? (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} size="large" />
        </View>
      ) : thread.isError && combinedMessages.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.title, { color: colors.text }]}>
            Could not load this conversation.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              refetch();
            }}
            style={styles.retry}
          >
            <Text style={{ color: colors.primary }}>Tap to retry</Text>
          </Pressable>
        </View>
      ) : (
        <AppHeaderKeyboardContainer>
          {conversation ? (
            <ConversationActions
              busy={manage.isUpdating || reply.closing}
              colors={colors}
              conversation={conversation}
              onDone={() => {
                // Done can finish after the owner already left this chat
                // (back button or swipe): never pop whichever screen is open.
                if (navigation.isFocused()) router.back();
              }}
              onUpdate={(change) =>
                change.status === 'resolved'
                  ? reply.closeAfterReplies(() => manage.update(change))
                  : manage.update(change)
              }
            />
          ) : null}
          {customer.isError && customer.data !== null ? (
            <CustomerUnavailable
              colors={colors}
              onRetry={() => {
                customer.refetch();
              }}
              stale={!!customer.data}
            />
          ) : null}
          {customer.data ? (
            <CustomerCard colors={colors} customer={customer.data} />
          ) : null}
          <ThreadContextBanner
            colors={colors}
            onOpenChat={(id) => router.push(`/(admin)/messages/${id}` as never)}
            priorChats={priorChats.data ?? []}
            refererPath={conversation?.refererPath}
          />
          <View style={styles.flex}>
            <FlashList<ThreadRow>
              contentContainerStyle={styles.list}
              data={rows}
              getItemType={(item) => item.kind}
              keyboardShouldPersistTaps="handled"
              keyExtractor={(item) => item.key}
              ListHeaderComponent={renderOlderHeader()}
              maintainVisibleContentPosition={{
                autoscrollToBottomThreshold: 0.2,
                startRenderingFromBottom: true,
              }}
              onStartReached={() => {
                if (!thread.isFetchNextPageError) {
                  loadEarlier();
                }
              }}
              onStartReachedThreshold={0.2}
              renderItem={({ item }) =>
                item.kind === 'day' ? (
                  <View style={styles.dayWrap}>
                    <Text
                      style={[
                        styles.day,
                        {
                          backgroundColor: colors.card,
                          color: colors.textSecondary,
                        },
                      ]}
                    >
                      {item.label}
                    </Text>
                  </View>
                ) : (
                  <MessageBubble
                    colors={colors}
                    message={item.message}
                    onDismiss={reply.dismissMessage}
                    onRetry={(clientId) => {
                      void reply.retryMessage(clientId);
                    }}
                  />
                )
              }
            />
          </View>
          {conversationId >= 4_000_000_000_000 &&
          conversation?.status === 'resolved' ? (
            <Text style={{ color: colors.text }}>
              This conversation is closed.
            </Text>
          ) : (
            <ReplyBox
              canSend={reply.canSend}
              colors={colors}
              draft={reply.draft}
              onChangeDraft={reply.setDraft}
              onSend={() => {
                void reply.send(latestId);
              }}
              status={reply.status}
            />
          )}
        </AppHeaderKeyboardContainer>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  centered: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    padding: SPACING.xl,
  },
  container: { flex: 1 },
  day: {
    borderRadius: 12,
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.size.sm,
    overflow: 'hidden',
    paddingHorizontal: SPACING.md,
    paddingVertical: 4,
  },
  dayWrap: { alignItems: 'center', marginVertical: SPACING.md },
  flex: { flex: 1 },
  list: { padding: SPACING.lg },
  retry: {
    alignItems: 'center',
    minHeight: SPACING.touchTarget,
    justifyContent: 'center',
  },
  title: {
    fontFamily: TYPOGRAPHY.fontFamily.semiBold,
    fontSize: TYPOGRAPHY.size.lg,
    textAlign: 'center',
  },
});
