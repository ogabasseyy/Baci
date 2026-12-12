import 'server-only';

import { z } from 'zod';
import { logger } from '@/lib/logger';
import type { SantaReviewEntry } from '@/schemas/santa-savings-review';
import { providerGet } from './merchant-inbox-client';
import type { MerchantInboxBinding } from './merchant-inbox-config';
import { MERCHANT_INBOX_REQUEST_TIMEOUT_MS } from './merchant-inbox-provider-read';

const id = z.number().int().positive();
const inboxSchema = z.object({
  inbox: z.object({ id }),
  source_id: z.string().min(1),
});
const contactSchema = z.object({
  id,
  identifier: z.string().nullable(),
  contact_inboxes: z.array(inboxSchema).optional(),
});
const conversationSchema = z.object({ id, inbox_id: id });
const DELIVERY_RESERVATION_MS = 2 * 60 * 1000;
const PROVIDER_WRITE_TIMEOUT_MS = 5_000;

function hasReadBudget(deadline: number) {
  // The shared read may retry within this full timeout.
  return performance.now() + MERCHANT_INBOX_REQUEST_TIMEOUT_MS <= deadline;
}

async function providerPost<T>(
  binding: MerchantInboxBinding,
  path: '/contacts' | '/conversations' | `/contacts/${number}/contact_inboxes`,
  body: object,
  schema: z.ZodType<T>,
  deadline: number
): Promise<T | null> {
  const url = new URL(
    `/api/v1/accounts/${binding.accountId}${path}`,
    binding.apiOrigin
  );
  const payload = JSON.stringify(body);
  const remaining = Math.floor(deadline - performance.now());
  if (remaining <= 0) return null;
  const signal = AbortSignal.timeout(
    Math.min(PROVIDER_WRITE_TIMEOUT_MS, remaining)
  );
  let status: number | undefined;
  let reason = 'http';
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        api_access_token: binding.apiAccessToken,
        'Content-Type': 'application/json',
      },
      body: payload,
      cache: 'no-store',
      redirect: 'error',
      signal,
    });
    status = response.status;
    if (response.ok) {
      const parsed = schema.safeParse(await response.json());
      if (parsed.success) return parsed.data;
      reason = 'invalid_body';
    }
  } catch (error) {
    // A dispatched POST may still settle at Chatwoot. Leave the reservation
    // intact so a later invocation can reconcile before retrying.
    if (signal.aborted) return null;
    reason = error instanceof SyntaxError ? 'invalid_json' : 'transport';
  }
  logger.warn({
    message: 'Santa Savings Chatwoot write failed',
    path: path.startsWith('/contacts/')
      ? '/contacts/:id/contact_inboxes'
      : path,
    status,
    reason,
  });
  throw new Error('Chatwoot case write failed');
}

async function getCaseContact(
  binding: MerchantInboxBinding,
  identifier: string,
  reserveWrite: () => Promise<boolean>,
  deadline: number
) {
  if (!hasReadBudget(deadline)) return null;
  const response = await providerGet(binding, '/contacts/search', {
    q: identifier,
    include_contact_inboxes: 'true',
  });
  if (!response.ok) throw new Error('Chatwoot contact search failed');
  const search = z
    .object({ payload: z.array(contactSchema) })
    .safeParse(response.body);
  if (!search.success)
    throw new Error('Unexpected Chatwoot contact search response');

  const found = search.data.payload.find(
    (contact) => contact.identifier === identifier
  );
  const source = found?.contact_inboxes?.find(
    (entry) => entry.inbox.id === binding.inboxId
  );
  if (found && source)
    return { contactId: found.id, sourceId: source.source_id };

  if (!(await reserveWrite())) return null;
  if (found) {
    // Same-account inbox rotation can leave the case contact linked only to the
    // former inbox. A stable source ID makes linking safe to retry after a lost reply.
    const linked = await providerPost(
      binding,
      `/contacts/${found.id}/contact_inboxes`,
      { inbox_id: binding.inboxId, source_id: identifier },
      inboxSchema,
      deadline
    );
    if (!linked) return null;
    if (linked.inbox.id !== binding.inboxId || linked.source_id !== identifier)
      throw new Error('Chatwoot case contact inbox mismatch');
    return { contactId: found.id, sourceId: linked.source_id };
  }

  const created = await providerPost(
    binding,
    '/contacts',
    {
      inbox_id: binding.inboxId,
      identifier,
      name: 'Santa Savings',
    },
    z.object({
      payload: z.object({ contact: contactSchema, contact_inbox: inboxSchema }),
    }),
    deadline
  );
  if (!created) return null;
  if (created.payload.contact_inbox.inbox.id !== binding.inboxId)
    throw new Error('Chatwoot contact was created in a different inbox');
  return {
    contactId: created.payload.contact.id,
    sourceId: created.payload.contact_inbox.source_id,
  };
}

function noteContent(entry: SantaReviewEntry) {
  // Avoid interpreting customer text as Markdown mentions, links or formatting.
  const plain = (text: string) => text.replace(/[\\`*_{}[\]()#+.!<>]/g, '\\$&');
  return [
    entry.decision === 'approved'
      ? 'Santa Savings · Approved'
      : 'Santa Savings · Needs review',
    `Goal: ${entry.goal_id}`,
    `Customer: ${entry.customer_id}`,
    `Device: ${plain(entry.device_name)}`,
    `Verified savings: NGN ${entry.verified_amount} of NGN ${entry.device_price}`,
    plain(entry.letter),
    ...(entry.good_deed ? [`Good deed: ${plain(entry.good_deed)}`] : []),
  ].join('\n\n');
}

export async function deliverSantaSavingsCase(
  binding: MerchantInboxBinding,
  entry: SantaReviewEntry,
  reserveAttempt: () => Promise<boolean>,
  deadline = Number.POSITIVE_INFINITY
): Promise<number | 'binding_mismatch' | null> {
  if (binding.merchantId !== entry.merchant_id) return 'binding_mismatch';
  const attemptedAt = entry.chatwoot_attempted_at
    ? Date.parse(entry.chatwoot_attempted_at)
    : null;
  let reserved = false;
  const reserveWrite = async () => {
    if (performance.now() >= deadline) return false;
    if (
      attemptedAt !== null &&
      (!Number.isFinite(attemptedAt) ||
        Date.now() - attemptedAt < DELIVERY_RESERVATION_MS)
    ) {
      return false;
    }
    // One per-case reservation fences every POST in this delivery. Reads can
    // reconcile an earlier write even while its reservation is still active.
    reserved ||= await reserveAttempt();
    return reserved;
  };

  // An internal case contact is deliberately unaddressable. No email/phone or
  // customer message leaves the app. A stable identifier recovers lost replies.
  const identifier = `santa-${entry.goal_id}`;
  const contact = await getCaseContact(
    binding,
    identifier,
    reserveWrite,
    deadline
  );
  if (!contact || !hasReadBudget(deadline)) return null;
  const existingResponse = await providerGet(
    binding,
    `/contacts/${contact.contactId}/conversations`
  );
  if (!existingResponse.ok) throw new Error('Chatwoot case lookup failed');
  const existing = z
    .object({ payload: z.array(conversationSchema) })
    .safeParse(existingResponse.body);
  if (!existing.success)
    throw new Error('Unexpected Chatwoot case lookup response');
  const conversation = existing.data.payload.find(
    (row) => row.inbox_id === binding.inboxId
  );
  if (conversation) return conversation.id;
  if (!(await reserveWrite())) return null;
  const created = await providerPost(
    binding,
    '/conversations',
    {
      contact_id: contact.contactId,
      inbox_id: binding.inboxId,
      source_id: contact.sourceId,
      status: 'open',
      message: {
        content: noteContent(entry),
        message_type: 'outgoing',
        private: true,
      },
    },
    conversationSchema,
    deadline
  );
  if (!created) return null;
  if (created.inbox_id !== binding.inboxId)
    throw new Error('Chatwoot case was created in a different inbox');
  return created.id;
}
