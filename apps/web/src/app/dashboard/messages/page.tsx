'use client';

import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useMerchantInbox } from '@/hooks/use-merchant-inbox';
import { closeDirectConversation } from '@/lib/merchant-inbox-api';
import { cn } from '@/lib/utils';
import { ConversationList } from './conversation-list';
import { ConversationThread } from './conversation-thread';
import { InsightsCard } from './insights-card';
import { ReplyBox } from './reply-box';

const STATE_MESSAGES = {
  loading: 'Loading your messages…',
  not_set_up: 'Messages are not set up for this store yet.',
  signed_out: 'Your session has ended. Sign in again to see your messages.',
  forbidden: 'You do not have permission to view customer messages.',
  unavailable:
    'Messages are temporarily unavailable. This page will retry automatically.',
} as const;

function EndSupport({
  id,
  receipt,
  onDone,
}: {
  id: number;
  receipt?: string;
  onDone: (id: number) => void;
}) {
  const [state, setState] = useState<'idle' | 'saving' | 'failed'>('idle');
  async function finish() {
    setState('saving');
    if (await closeDirectConversation(id, receipt)) {
      onDone(id);
      return;
    }
    setState('failed');
  }
  return (
    <div>
      <Button
        variant="outline"
        disabled={!receipt || state === 'saving'}
        onClick={finish}
      >
        End support and return to AI
      </Button>
      {state === 'failed' && (
        <p role="alert">
          Could not close this conversation. Refresh and read the latest
          messages before trying again.
        </p>
      )}
    </div>
  );
}
export default function MessagesPage() {
  const inbox = useMerchantInbox();
  const hasSelection = inbox.selectedId !== null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Messages</h1>
        <p className="text-muted-foreground">
          Chat with customers who message your store.
        </p>
      </div>

      {inbox.listState !== 'ready' ? (
        <Card className="p-6">
          <p
            role={inbox.listState === 'loading' ? 'status' : 'alert'}
            className="text-sm text-muted-foreground"
          >
            {STATE_MESSAGES[inbox.listState]}
          </p>
        </Card>
      ) : (
        <>
          {inbox.partial && (
            <p role="status">
              Some conversations may be missing or out of date.
            </p>
          )}
          <InsightsCard />
          <Card className="grid h-[70vh] min-h-[420px] overflow-hidden p-0 md:grid-cols-[minmax(240px,320px)_1fr]">
            <section
              aria-label="Conversations"
              className={cn(
                'overflow-y-auto md:border-r',
                hasSelection && 'hidden md:block'
              )}
            >
              <ConversationList
                conversations={inbox.conversations}
                selectedId={inbox.selectedId}
                onSelect={inbox.selectConversation}
              />
              {inbox.hasMoreConversations && (
                <p className="border-t px-4 py-3 text-xs text-muted-foreground">
                  Showing your most recent conversations.{' '}
                  <Button variant="link" onClick={inbox.loadMore}>
                    Load more conversations
                  </Button>
                </p>
              )}
            </section>

            <section
              aria-label="Conversation"
              className={cn(
                'min-h-0 flex-col',
                hasSelection ? 'flex' : 'hidden md:flex'
              )}
            >
              {hasSelection ? (
                <>
                  <header className="flex items-center gap-2 border-b px-4 py-3">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="md:hidden"
                      aria-label="Back to conversations"
                      onClick={() => inbox.selectConversation(null)}
                    >
                      <ArrowLeft className="size-4" aria-hidden="true" />
                    </Button>
                    <div className="min-w-0 flex-1">
                      <h2 className="truncate font-semibold">
                        {inbox.selectedConversation?.customerName ?? 'Customer'}
                      </h2>
                      {inbox.selectedConversation?.refererPath && (
                        <p className="truncate text-xs text-muted-foreground">
                          From {inbox.selectedConversation.refererPath}
                        </p>
                      )}
                    </div>
                  </header>
                  {/* Keyed so scroll position never carries into another chat.
                      The two keys differ: siblings sharing one key are not
                      unmounted on a switch, which stacked every opened chat. */}
                  <ConversationThread
                    key={`thread-${inbox.selectedId}`}
                    messages={inbox.messages}
                    ownReplyId={inbox.ownReplyId}
                    state={inbox.threadState}
                    hasOlder={inbox.hasOlderMessages}
                    loadingOlder={inbox.loadingOlderMessages}
                    onLoadEarlier={() => {
                      void inbox.loadEarlierMessages();
                    }}
                  />
                  {inbox.selectedId !== null &&
                    inbox.selectedId >= 4_000_000_000_000 &&
                    inbox.selectedConversation?.status === 'open' && (
                      <EndSupport
                        key={inbox.selectedId}
                        id={inbox.selectedId}
                        receipt={inbox.receipt}
                        onDone={inbox.markDone}
                      />
                    )}
                  {/* Keyed so a draft never carries into another conversation. */}
                  {(inbox.selectedId ?? 0) >= 4_000_000_000_000 &&
                  inbox.selectedConversation?.status === 'resolved' ? (
                    <p>This conversation is closed.</p>
                  ) : (
                    <ReplyBox
                      key={`reply-${inbox.selectedId}`}
                      error={inbox.sendError}
                      sending={inbox.sending}
                      onSend={inbox.sendReply}
                    />
                  )}
                </>
              ) : (
                <p className="m-auto p-6 text-sm text-muted-foreground">
                  Select a conversation to read and reply.
                </p>
              )}
            </section>
          </Card>
        </>
      )}
    </div>
  );
}
