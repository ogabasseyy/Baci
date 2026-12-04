import 'server-only';

import { z } from 'zod';
import type { SantaReviewEntry } from '@/schemas/santa-savings-review';
import { providerGet } from './merchant-inbox-client';
import type { MerchantInboxBinding } from './merchant-inbox-config';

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

async function providerPost(
  binding: MerchantInboxBinding,
  path: string,
  body: object
): Promise<unknown> {
  const url = new URL(
    `/api/v1/accounts/${binding.accountId}${path}`,
    binding.apiOrigin
  );
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        api_access_token: binding.apiAccessToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

async function getCaseContact(
  binding: MerchantInboxBinding,
  identifier: string
) {
  const response = await providerGet(binding, '/contacts/search', {
    q: identifier,
    include_contact_inboxes: 'true',
  });
  if (!response.ok) return null;
  const search = z
    .object({ payload: z.array(contactSchema) })
    .safeParse(response.body);
  if (!search.success) return null;

  const found = search.data.payload.find(
    (contact) => contact.identifier === identifier
  );
  if (found) {
    const source = found.contact_inboxes?.find(
      (entry) => entry.inbox.id === binding.inboxId
    );
    return source ? { contactId: found.id, sourceId: source.source_id } : null;
  }

  const created = z
    .object({
      payload: z.object({ contact: contactSchema, contact_inbox: inboxSchema }),
    })
    .safeParse(
      await providerPost(binding, '/contacts', {
        inbox_id: binding.inboxId,
        identifier,
        name: `Santa Savings ${identifier.slice(-8)}`,
      })
    );
  if (
    !created.success ||
    created.data.payload.contact_inbox.inbox.id !== binding.inboxId
  )
    return null;
  return {
    contactId: created.data.payload.contact.id,
    sourceId: created.data.payload.contact_inbox.source_id,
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
  reserveAttempt: () => Promise<boolean>
): Promise<number | null> {
  if (binding.merchantId !== entry.merchant_id) return null;
  // An internal case contact is deliberately unaddressable. No email/phone or
  // customer message leaves the app. A stable identifier recovers lost replies.
  const identifier = `santa-${entry.goal_id}`;
  const contact = await getCaseContact(binding, identifier);
  if (!contact) return null;
  const existingResponse = await providerGet(
    binding,
    `/contacts/${contact.contactId}/conversations`
  );
  if (!existingResponse.ok) return null;
  const existing = z
    .object({ payload: z.array(conversationSchema) })
    .safeParse(existingResponse.body);
  if (!existing.success) return null;
  const conversation = existing.data.payload.find(
    (row) => row.inbox_id === binding.inboxId
  );
  if (conversation) return conversation.id;
  // Reconcile by contact before retrying an ambiguous write. A reservation
  // outlives the cron invocation so an overlapping run cannot retry its POST.
  if (entry.chatwoot_attempted_at) {
    const attemptedAt = Date.parse(entry.chatwoot_attempted_at);
    if (
      !Number.isFinite(attemptedAt) ||
      Date.now() - attemptedAt < DELIVERY_RESERVATION_MS
    ) {
      return null;
    }
  }
  if (!(await reserveAttempt())) return null;
  const created = conversationSchema.safeParse(
    await providerPost(binding, '/conversations', {
      contact_id: contact.contactId,
      inbox_id: binding.inboxId,
      source_id: contact.sourceId,
      status: 'open',
      message: {
        content: noteContent(entry),
        message_type: 'outgoing',
        private: true,
      },
    })
  );
  return created.success && created.data.inbox_id === binding.inboxId
    ? created.data.id
    : null;
}
