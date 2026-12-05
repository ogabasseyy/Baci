import { afterEach, expect, it, vi } from 'vitest';
import type { SantaReviewEntry } from '@/schemas/santa-savings-review';
import { deliverSantaSavingsCase } from './santa-savings-review';

const merchantId = '10000000-0000-4000-8000-000000000001';
const binding = {
  merchantId,
  accountId: 3,
  inboxId: 8,
  apiAccessToken: 'synthetic-chatwoot-token',
  apiOrigin: 'http://127.0.0.1:8478',
};
const entry: SantaReviewEntry = {
  merchant_id: merchantId,
  customer_id: '10000000-0000-4000-8000-000000000003',
  goal_id: '20000000-0000-4000-8000-000000000002',
  device_name: 'Synthetic phone',
  device_price: 1000,
  verified_amount: 800,
  letter: 'My letter',
  good_deed: 'I helped a neighbour.',
  decision: 'review',
  chatwoot_attempted_at: null,
};
const contact = {
  id: 17,
  identifier: `santa-${entry.goal_id}`,
  contact_inboxes: [{ inbox: { id: 7 }, source_id: 'previous-inbox-source' }],
};
const targetLink = { inbox: { id: 8 }, source_id: contact.identifier };
const paths = {
  create: '/api/v1/accounts/3/contacts',
  link: '/api/v1/accounts/3/contacts/17/contact_inboxes',
  conversation: '/api/v1/accounts/3/conversations',
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([
  ['contact creation', [], paths.create],
  ['inbox linking', [contact], paths.link],
] as const)('allows only the reserved worker to POST during overlapping %s', async (_, searchResults, firstWrite) => {
  const bothWorkersSearched = Promise.withResolvers<void>();
  const writes: string[] = [];
  let searched = 0;
  let reserved = false;
  const claim = vi.fn(async () => {
    if (reserved) return false;
    reserved = true;
    return true;
  });

  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL, request: RequestInit) => {
      if (url.pathname.endsWith('/contacts/search')) {
        if (++searched === 2) bothWorkersSearched.resolve();
        await bothWorkersSearched.promise;
        return Response.json({ payload: searchResults });
      }
      if (request.method !== 'POST') return Response.json({ payload: [] });
      writes.push(url.pathname);
      if (url.pathname === paths.create) {
        return Response.json({
          payload: { contact, contact_inbox: targetLink },
        });
      }
      if (url.pathname === paths.link) return Response.json(targetLink);
      return Response.json({ id: 24, inbox_id: 8 });
    })
  );

  const delivered = await Promise.all([
    deliverSantaSavingsCase(binding, entry, claim),
    deliverSantaSavingsCase(binding, entry, claim),
  ]);

  expect(delivered.filter((result) => result !== null)).toEqual([24]);
  expect(claim).toHaveBeenCalledTimes(2);
  expect(writes).toEqual([firstWrite, paths.conversation]);
});

it.each([
  ['missing case contact', []],
  ['case contact linked only to a former inbox', [contact]],
] as const)('does not write with a fresh ambiguous reservation and %s', async (_, searchResults) => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ payload: searchResults }));
  const claim = vi.fn(async () => true);
  vi.stubGlobal('fetch', fetch);

  await expect(
    deliverSantaSavingsCase(
      binding,
      {
        ...entry,
        chatwoot_attempted_at: new Date().toISOString(),
      },
      claim
    )
  ).resolves.toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(claim).not.toHaveBeenCalled();
});

it('reuses a contact created before a lost response after the reservation expires', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  const controller = new AbortController();
  const writes: string[] = [];
  let contactExists = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL, request: RequestInit) => {
      if (url.pathname.endsWith('/contacts/search')) {
        return Response.json({
          payload: contactExists
            ? [{ ...contact, contact_inboxes: [targetLink] }]
            : [],
        });
      }
      if (request.method !== 'POST') return Response.json({ payload: [] });
      writes.push(url.pathname);
      if (url.pathname === paths.create) {
        contactExists = true;
        expect(request.signal).toBe(controller.signal);
        controller.abort(new DOMException('Lost reply', 'TimeoutError'));
        throw controller.signal.reason;
      }
      return Response.json({ id: 24, inbox_id: 8 });
    })
  );
  const firstClaim = vi.fn(async () => {
    timeout.mockReturnValueOnce(controller.signal);
    return true;
  });
  const retryClaim = vi.fn(async () => true);

  await expect(
    deliverSantaSavingsCase(binding, entry, firstClaim)
  ).resolves.toBeNull();
  expect(firstClaim).toHaveBeenCalledOnce();
  await expect(
    deliverSantaSavingsCase(
      binding,
      {
        ...entry,
        chatwoot_attempted_at: new Date().toISOString(),
      },
      retryClaim
    )
  ).resolves.toBeNull();
  expect(retryClaim).not.toHaveBeenCalled();
  expect(writes).toEqual([paths.create]);

  await expect(
    deliverSantaSavingsCase(
      binding,
      {
        ...entry,
        chatwoot_attempted_at: new Date(0).toISOString(),
      },
      retryClaim
    )
  ).resolves.toBe(24);
  expect(retryClaim).toHaveBeenCalledOnce();
  expect(writes).toEqual([paths.create, paths.conversation]);
});
