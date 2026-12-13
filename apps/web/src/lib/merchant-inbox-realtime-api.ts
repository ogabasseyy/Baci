import { buildCsrfHeaders } from '@/lib/csrf';
import {
  type MerchantInboxRealtimeTicket,
  merchantInboxRealtimeTokenResponseSchema,
} from '@/schemas/merchant-inbox';

export type { MerchantInboxRealtimeTicket };

export async function fetchMerchantInboxRealtimeToken(): Promise<MerchantInboxRealtimeTicket | null> {
  try {
    const response = await fetch('/api/merchant/inbox/realtime-token', {
      cache: 'no-store',
      credentials: 'same-origin',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const parsed = merchantInboxRealtimeTokenResponseSchema.safeParse(
      await response.json()
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function markMerchantInboxRead(
  conversationId: number,
  ownershipToken?: string
): Promise<boolean> {
  try {
    const response = await fetch(
      `/api/merchant/inbox/conversations/${conversationId}/read`,
      {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: buildCsrfHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify(ownershipToken ? { ownershipToken } : {}),
        signal: AbortSignal.timeout(10_000),
      }
    );
    return response.ok;
  } catch {
    return false;
  }
}
