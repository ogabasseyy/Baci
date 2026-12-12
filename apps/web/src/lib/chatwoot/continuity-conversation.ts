import 'server-only';
export type Binding = {
  merchantId: string;
  accountId: number;
  inboxId: number;
};
export type Snapshot = {
  id?: number;
  account_id?: number;
  inbox_id?: number;
  status: string;
  custom_attributes?: unknown;
};

export function matchesConversation(
  binding: Binding,
  snapshot: Snapshot | null,
  conversationId: number
) {
  return (
    snapshot?.id === conversationId &&
    snapshot.inbox_id === binding.inboxId &&
    (snapshot.account_id === undefined ||
      snapshot.account_id === binding.accountId) &&
    snapshot.status === 'pending'
  );
}
