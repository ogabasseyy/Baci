import {
  type InboxConversation,
  type InboxRealtimeTicket,
  type InboxWaitingCount,
  inboxPriorConversationsResponseSchema,
  inboxRealtimeTokenResponseSchema,
  inboxWaitingCountResponseSchema,
} from '@/schemas/merchant-inbox';
import { apiClient } from './api-client';

const BASE = '/api/merchant/inbox';

/** Marks a conversation as read in Chatwoot so its unread badge clears. */
export async function markInboxConversationRead(
  conversationId: number,
  ownershipToken?: string
): Promise<void> {
  await apiClient<unknown>(`${BASE}/conversations/${conversationId}/read`, {
    method: 'POST',
    body: JSON.stringify(ownershipToken ? { ownershipToken } : {}),
  });
}

/** Earlier conversations from the same contact within this store's inbox. */
export async function fetchInboxPriorConversations(
  conversationId: number
): Promise<InboxConversation[]> {
  const data = await apiClient<unknown>(
    `${BASE}/conversations/${conversationId}/history`
  );
  return inboxPriorConversationsResponseSchema.parse(data).conversations;
}

/** Lightweight count of active chats waiting for a store reply. */
export async function fetchInboxWaitingCount(): Promise<InboxWaitingCount> {
  const data = await apiClient<unknown>(`${BASE}/waiting-count`);
  return inboxWaitingCountResponseSchema.parse(data);
}

/** Short-lived WebSocket ticket for Cloudflare Durable Object wakeups. */
export async function fetchInboxRealtimeToken(): Promise<InboxRealtimeTicket> {
  const data = await apiClient<unknown>(`${BASE}/realtime-token`);
  return inboxRealtimeTokenResponseSchema.parse(data);
}
