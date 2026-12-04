import { afterEach, describe, expect, it, vi } from 'vitest';

import { logger } from '@/lib/logger';
import { santaReviewEntrySchema } from '@/schemas/santa-savings-review';
import { deliverSantaSavingsCase } from './santa-savings-review';

vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));

const merchantId = '10000000-0000-4000-8000-000000000001';
const binding = {
  merchantId,
  accountId: 3,
  inboxId: 8,
  apiAccessToken: 'synthetic-chatwoot-token',
  apiOrigin: 'http://127.0.0.1:8478',
};
const entry = santaReviewEntrySchema.parse({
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
});
const contact = {
  id: 17,
  identifier: `santa-${entry.goal_id}`,
  contact_inboxes: [{ inbox: { id: 8 }, source_id: 'santa-case' }],
};

afterEach(() => vi.unstubAllGlobals());

describe('Santa Savings staff delivery', () => {
  it('creates an internal contact and submits an approved first-time shopper case', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ payload: [] }))
      .mockResolvedValueOnce(
        Response.json({
          payload: { contact, contact_inbox: contact.contact_inboxes[0] },
        })
      )
      .mockResolvedValueOnce(Response.json({ payload: [] }))
      .mockResolvedValueOnce(Response.json({ id: 24, inbox_id: 8 }));
    vi.stubGlobal('fetch', fetch);

    const approved = {
      ...entry,
      decision: 'approved' as const,
      good_deed: null,
    };
    expect(
      await deliverSantaSavingsCase(binding, approved, async () => true)
    ).toBe(24);
    const [contactUrl, contactRequest] = fetch.mock.calls[1];
    expect(contactUrl.pathname).toBe('/api/v1/accounts/3/contacts');
    expect(JSON.parse(contactRequest.body)).toEqual({
      inbox_id: 8,
      identifier: contact.identifier,
      name: 'Santa Savings',
    });
    expect(JSON.parse(fetch.mock.calls[3][1].body)).toMatchObject({
      status: 'open',
      message: { private: true, content: expect.stringContaining('Approved') },
    });
  });

  it('creates a private note in the merchant inbox without a customer contact address', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ payload: [contact] }))
      .mockResolvedValueOnce(Response.json({ payload: [] }))
      .mockResolvedValueOnce(Response.json({ id: 24, inbox_id: 8 }));
    vi.stubGlobal('fetch', fetch);
    const claim = vi.fn(async () => true);
    expect(await deliverSantaSavingsCase(binding, entry, claim)).toBe(24);
    expect(claim).toHaveBeenCalledOnce();
    const request = fetch.mock.calls[2];
    expect(request[0].pathname).toBe('/api/v1/accounts/3/conversations');
    expect(JSON.parse(request[1].body)).toMatchObject({
      contact_id: 17,
      inbox_id: 8,
      source_id: 'santa-case',
      message: {
        private: true,
        content: expect.stringContaining('Good deed: I helped a neighbour'),
      },
    });
  });

  it('recovers a previously created conversation without creating another', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ payload: [contact] }))
      .mockResolvedValueOnce(
        Response.json({ payload: [{ id: 24, inbox_id: 8 }] })
      );
    vi.stubGlobal('fetch', fetch);
    const claim = vi.fn(async () => true);
    expect(
      await deliverSantaSavingsCase(
        binding,
        { ...entry, chatwoot_attempted_at: new Date().toISOString() },
        claim
      )
    ).toBe(24);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(claim).not.toHaveBeenCalled();
  });

  it('does not blindly retry an unresolved delivery or cross merchant scope', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ payload: [contact] }))
      .mockResolvedValueOnce(Response.json({ payload: [] }));
    vi.stubGlobal('fetch', fetch);
    const claim = vi.fn(async () => true);
    expect(
      await deliverSantaSavingsCase(
        binding,
        { ...entry, merchant_id: 'other' },
        claim
      )
    ).toBe('binding_mismatch');
    expect(fetch).not.toHaveBeenCalled();
    expect(claim).not.toHaveBeenCalled();
    expect(
      await deliverSantaSavingsCase(
        binding,
        { ...entry, chatwoot_attempted_at: new Date().toISOString() },
        claim
      )
    ).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(claim).not.toHaveBeenCalled();
  });

  it('retries an expired reservation after Chatwoot confirms the case is absent', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ payload: [contact] }))
      .mockResolvedValueOnce(Response.json({ payload: [] }))
      .mockResolvedValueOnce(Response.json({ id: 24, inbox_id: 8 }));
    vi.stubGlobal('fetch', fetch);
    const claim = vi.fn(async () => true);
    expect(
      await deliverSantaSavingsCase(
        binding,
        { ...entry, chatwoot_attempted_at: new Date(0).toISOString() },
        claim
      )
    ).toBe(24);
    expect(claim).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[2][1].method).toBe('POST');
  });

  it('records a rejected case POST without logging the provider body', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ payload: [contact] }))
        .mockResolvedValueOnce(Response.json({ payload: [] }))
        .mockResolvedValueOnce(new Response('private details', { status: 503 }))
    );

    await expect(
      deliverSantaSavingsCase(binding, entry, async () => true)
    ).rejects.toThrow('Chatwoot case write failed');
    expect(logger.warn).toHaveBeenCalledWith({
      message: 'Santa Savings Chatwoot write failed',
      path: '/conversations',
      status: 503,
      reason: 'http',
    });
  });
});
