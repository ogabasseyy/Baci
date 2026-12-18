import 'server-only';

import {
  type MerchantInboxConversation,
  type MerchantInboxMessage,
  providerInboxMessageListSchema,
} from '@/schemas/merchant-inbox';
import {
  failure,
  getMerchantInboxConversation,
  listMerchantInboxConversations,
  type MerchantInboxFailure,
  providerGet,
} from './merchant-inbox-client';
import type { MerchantInboxBinding } from './merchant-inbox-config';
import {
  compareMerchantInboxMessages,
  projectMerchantInboxConversation,
  projectMerchantInboxMessage,
} from './merchant-inbox-projection';
import { PROVIDER_MESSAGE_PAGE_SIZE } from './merchant-inbox-provider-limits';
import { MERCHANT_INBOX_REQUEST_TIMEOUT_MS } from './merchant-inbox-provider-read';
import { verifyConversationOwnershipToken } from './merchant-inbox-realtime';
import { matchesView } from './merchant-inbox-views';

const MIN_VISIBLE_MESSAGES_PER_PAGE = 12;
const MAX_BACKFILL_PAGES = 3;
const MAX_PRIOR_CONVERSATIONS = 10;
const MAX_WAITING_COUNT_PAGES = 3;

export interface ParsedMessagePage {
  messages: MerchantInboxMessage[];
  hasOlder: boolean;
  nextBefore: number | null;
}

/**
 * Fetches one message page from Chatwoot, backfilling up to 2 extra older pages
 * when hidden private/activity rows leave fewer than 12 visible messages.
 */
export async function fetchBackfilledMessagePage(
  binding: MerchantInboxBinding,
  conversationId: number,
  initialBefore?: number
): Promise<{ ok: true; page: ParsedMessagePage } | MerchantInboxFailure> {
  const collected: MerchantInboxMessage[] = [];
  const seenIds = new Set<number>();
  let cursor = initialBefore;
  let hasOlder = false;
  let nextBefore: number | null = null;

  for (let attempt = 0; attempt < MAX_BACKFILL_PAGES; attempt += 1) {
    const response = await providerGet(
      binding,
      `/conversations/${conversationId}/messages`,
      cursor ? { before: String(cursor) } : undefined
    );
    if (!response.ok) {
      if (attempt > 0 && collected.length > 0) {
        return {
          ok: true,
          page: {
            messages: collected.sort(compareMerchantInboxMessages),
            hasOlder: true,
            nextBefore: cursor ?? null,
          },
        };
      }
      return failure(response);
    }
    const parsed = providerInboxMessageListSchema.safeParse(response.body);
    if (!parsed.success) {
      if (attempt > 0 && collected.length > 0) {
        return {
          ok: true,
          page: {
            messages: collected.sort(compareMerchantInboxMessages),
            hasOlder: true,
            nextBefore: cursor ?? null,
          },
        };
      }
      return { ok: false, code: 'unavailable' };
    }
    for (const raw of parsed.data.payload) {
      const projected = projectMerchantInboxMessage(raw);
      if (projected && !seenIds.has(projected.id)) {
        seenIds.add(projected.id);
        collected.push(projected);
      }
    }
    const rawIds = parsed.data.payload
      .map((raw) =>
        raw !== null && typeof raw === 'object'
          ? (raw as { id?: unknown }).id
          : null
      )
      .filter(
        (id): id is number =>
          typeof id === 'number' && Number.isSafeInteger(id) && id > 0
      );
    hasOlder =
      parsed.data.payload.length >= PROVIDER_MESSAGE_PAGE_SIZE &&
      rawIds.length > 0;
    nextBefore = hasOlder ? Math.min(...rawIds) : null;

    if (
      collected.length >= MIN_VISIBLE_MESSAGES_PER_PAGE ||
      !hasOlder ||
      nextBefore === null ||
      (cursor !== undefined && nextBefore >= cursor)
    ) {
      break;
    }
    cursor = nextBefore;
  }

  return {
    ok: true,
    page: {
      messages: collected.sort(compareMerchantInboxMessages),
      hasOlder,
      nextBefore,
    },
  };
}

/** Marks a bound conversation as seen by the merchant (`update_last_seen`). */
export async function markMerchantInboxConversationRead(
  binding: MerchantInboxBinding,
  input: { conversationId: number; ownershipToken?: string }
): Promise<{ ok: true } | MerchantInboxFailure> {
  const proofValid = verifyConversationOwnershipToken(
    binding,
    input.conversationId,
    input.ownershipToken
  );
  if (!proofValid) {
    const owned = await getMerchantInboxConversation(
      binding,
      input.conversationId
    );
    if (!owned.ok) return owned;
  }
  const url = new URL(
    `/api/v1/accounts/${binding.accountId}/conversations/${input.conversationId}/update_last_seen`,
    binding.apiOrigin
  );
  try {
    const response = await fetch(url, {
      method: 'POST',
      cache: 'no-store',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        api_access_token: binding.apiAccessToken,
      },
      body: '{}',
      redirect: 'error',
      signal: AbortSignal.timeout(MERCHANT_INBOX_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) return failure({ status: response.status });
    return { ok: true };
  } catch {
    return { ok: false, code: 'unavailable' };
  }
}

/**
 * Lists earlier conversations for the same contact within this store's inbox
 * (excluding the currently open conversation).
 */
export async function listContactPriorConversations(
  binding: MerchantInboxBinding,
  conversationId: number
): Promise<
  | { ok: true; conversations: MerchantInboxConversation[] }
  | MerchantInboxFailure
> {
  const owned = await getMerchantInboxConversation(binding, conversationId);
  if (!owned.ok) return owned;
  const contactId = owned.conversation.contactId;
  if (!contactId) return { ok: true, conversations: [] };

  const response = await providerGet(
    binding,
    `/contacts/${contactId}/conversations`
  );
  if (!response.ok) return failure(response);
  const body = response.body;
  const rawList =
    body &&
    typeof body === 'object' &&
    Array.isArray((body as { payload?: unknown }).payload)
      ? (body as { payload: unknown[] }).payload
      : null;
  if (!rawList) return { ok: false, code: 'unavailable' };

  const conversations = rawList
    .map((row) => projectMerchantInboxConversation(row, binding.inboxId))
    .filter(
      (c): c is MerchantInboxConversation =>
        c !== null && c.id !== conversationId
    )
    .sort((a, b) => {
      const left = a.lastActivityAt ?? '';
      const right = b.lastActivityAt ?? '';
      if (left !== right) return left > right ? -1 : 1;
      return b.id - a.id;
    })
    .slice(0, MAX_PRIOR_CONVERSATIONS);

  return { ok: true, conversations };
}

async function collectStatusPages(
  binding: MerchantInboxBinding,
  status: 'open' | 'pending'
): Promise<
  | { ok: true; conversations: MerchantInboxConversation[]; hasMore: boolean }
  | MerchantInboxFailure
> {
  const collected: MerchantInboxConversation[] = [];
  let hasMore = false;
  for (let page = 1; page <= MAX_WAITING_COUNT_PAGES; page += 1) {
    const result = await listMerchantInboxConversations(binding, {
      page,
      status,
    });
    if (!result.ok) return result;
    collected.push(...result.conversations);
    hasMore = result.hasMore;
    if (!hasMore) break;
  }
  return { ok: true, conversations: collected, hasMore };
}

/**
 * Lightweight count of conversations waiting for a store reply. Queries only
 * active (`open` + `pending`) conversations in parallel and uses the provider's
 * own `hasMore` signal instead of a hardcoded page size.
 */
export async function getMerchantInboxWaitingCount(
  binding: MerchantInboxBinding
): Promise<
  { ok: true; count: number; hasMore: boolean } | MerchantInboxFailure
> {
  const [openResult, pendingResult] = await Promise.all([
    collectStatusPages(binding, 'open'),
    collectStatusPages(binding, 'pending'),
  ]);
  if (!openResult.ok) return openResult;
  if (!pendingResult.ok) return pendingResult;

  const seen = new Set<number>();
  let count = 0;
  for (const chat of [
    ...openResult.conversations,
    ...pendingResult.conversations,
  ]) {
    if (seen.has(chat.id)) continue;
    seen.add(chat.id);
    if (matchesView(chat, 'needs_reply')) {
      count += 1;
    }
  }
  return {
    ok: true,
    count,
    hasMore: openResult.hasMore || pendingResult.hasMore,
  };
}
