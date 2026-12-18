import { humanChat } from '@baci/shared/storefront';
import { NextRequest } from 'next/server';
import { Pool } from 'pg';
import { expect, it, vi } from 'vitest';
import {
  inboxConversationsResponseSchema,
  inboxReplyResponseSchema,
  inboxThreadResponseSchema,
} from '../../../../../mobile-admin/schemas/merchant-inbox';

const m = vi.hoisted(() => ({
  rpc: vi.fn(),
  alert: vi.fn(),
  push: vi.fn(),
  record: vi.fn(async () => ({
    ok: true,
    outcome: 'notified',
    duplicate: false,
  })),
  admin: '11111111-1111-4111-8111-111111111111',
  bound: true,
  edit: true,
}));
vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => ({ rpc: m.rpc }),
}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  after: (fn: () => unknown) => fn(),
}));
vi.mock('@/lib/agentic/agentic-chat-tenant', () => ({
  resolveAgenticChatTenant: () => null,
}));
vi.mock('@/lib/ekaette-shopping/catalog-tenant', () => ({
  resolveCatalogTenant: () => ({
    merchantId: '11111111-1111-4111-8111-111111111111',
    merchantSlug: 'demo',
  }),
}));
vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: () => ({ user: { id: 'owner' }, supabase: {} }),
  hasPermission: (_: unknown, __: unknown, action: string) =>
    action === 'view' || m.edit,
}));
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: () => ({ merchantId: m.admin }),
  toUserAccess: () => ({}),
}));
vi.mock('@/lib/chatwoot/merchant-inbox-config', () => ({
  getMerchantInboxBinding: () => (m.bound ? { merchantId: m.admin } : null),
}));
vi.mock('@/lib/chatwoot/merchant-inbox-list-with-customers', () => ({
  listConversationsWithCustomers: async () => {
    throw Error('Chatwoot offline');
  },
}));
vi.mock('@/lib/chatwoot/merchant-inbox-extra-client', () => ({
  getMerchantInboxWaitingCount: async () => {
    throw Error('offline');
  },
}));
vi.mock('@/lib/chatwoot/chat-event-intake', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  recordChatCustomerMessage: m.record,
}));
vi.mock('@/lib/chatwoot/chat-event-push', () => ({
  sendChatEventPush: m.push,
}));
vi.mock('@/lib/chatwoot/chat-handover-alert', () => ({
  alertMerchantOfHandover: m.alert,
}));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: () => ({ valid: true }) }));

import { GET as profile } from '../merchant/inbox/conversations/[conversationId]/customer/route';
import {
  GET,
  POST,
} from '../merchant/inbox/conversations/[conversationId]/messages/route';
import { POST as markRead } from '../merchant/inbox/conversations/[conversationId]/read/route';
import { PATCH } from '../merchant/inbox/conversations/[conversationId]/route';
import { GET as list } from '../merchant/inbox/conversations/route';
import { GET as count } from '../merchant/inbox/waiting-count/route';

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/ai/provider', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  checkRateLimit: () => ({ allowed: true }),
}));

import { humanRequest } from './human';
import { POST as chatPost } from './route';

// Run with ci_scripts/test_direct_chat.sh, against its private, throwaway socket.
const socket = process.env.BACI_TEST_INBOX_SOCKET;
it.skipIf(!socket)('round trip with Chatwoot offline', async () => {
  vi.stubEnv('EKAETTE_CHAT_EVENT_RPC_SECRET', 'x'.repeat(40));
  const db = new Pool({
    host: socket,
    port: 55481,
    database: 'postgres',
    user: 'anon',
    max: 6,
  });
  try {
    m.rpc.mockImplementation(async (_, v) => ({
      data: (
        await db.query(
          'select public.direct_chat_inbox($1,$2,$3,$4) as result',
          [v.p_merchant, v.p_payload, v.p_issued, v.p_proof]
        )
      ).rows[0].result,
    }));
    const req = (body?: unknown) =>
      new NextRequest('https://demo.test/api/chat', {
        headers: {
          'x-baci-storefront-slug': 'demo',
          'content-type': 'application/json',
        },
        ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
      });
    let key = '';
    const send = vi.fn((command: { op: string }) => {
      const request = req(command);
      request.headers.set('x-baci-human-chat', command.op);
      return chatPost(request);
    });
    const make = () =>
      humanChat({
        slug: 'demo',
        uuid: () => crypto.randomUUID(),
        send,
        load: () => key,
        save: (v) => {
          key = v;
        },
      });
    const ai = vi
      .fn()
      .mockResolvedValue(new Response('offline', { status: 503 }));
    const shop = make();
    const history = [
      { role: 'user', content: 'Phone?' },
      { role: 'assistant', content: 'Blue or black?' },
      { role: 'user', content: 'Blue' },
    ];
    expect(await (await shop.request(ai, history)).text()).toContain('team');
    expect(m.alert).toHaveBeenCalledOnce();
    await send(send.mock.calls[0][0]);
    expect(m.alert).toHaveBeenCalledTimes(2);
    expect(m.alert.mock.calls[1][0]).toEqual(m.alert.mock.calls[0][0]);
    const foreign = await humanRequest(req(), {
      op: 'poll',
      token: 'a'.repeat(72),
      after: 0,
    });
    expect(foreign.status).toBe(404);
    expect((await (await count(req())).json()).count).toBe(1);
    expect((await (await count(req())).json()).hasMore).toBe(true);
    expect((await (await list(req())).json()).partial).toBe('chatwoot');
    expect(
      (await list(new NextRequest('https://demo.test/?view=returning'))).status
    ).toBe(503);
    const rows = inboxConversationsResponseSchema.parse(
      await (await list(req())).json()
    ).conversations;
    expect(rows).toHaveLength(1);
    const ctx = {
      params: Promise.resolve({ conversationId: String(rows[0].id) }),
    };
    expect(await (await profile(req(), ctx)).json()).toEqual({
      customer: null,
    });
    const thread = async () =>
      inboxThreadResponseSchema.parse(await (await GET(req(), ctx)).json())
        .messages;
    expect((await thread()).map((x) => x.text)).toEqual(
      history.map((m) => m.content)
    );
    m.admin = '22222222-2222-4222-8222-222222222222';
    expect((await GET(req(), ctx)).status).toBe(404);
    expect((await POST(req({ content: 'wrong store' }), ctx)).status).toBe(404);
    m.admin = '11111111-1111-4111-8111-111111111111';
    m.bound = false;
    m.admin = '22222222-2222-4222-8222-222222222222';
    expect((await list(req())).status).toBe(404);
    m.admin = '11111111-1111-4111-8111-111111111111';
    m.edit = false;
    expect((await POST(req({ content: 'blocked' }), ctx)).status).toBe(403);
    m.edit = true;
    const reply = {
      content: 'Yes, available',
      clientMessageId: 'same-message',
      ownershipToken: (await (await GET(req(), ctx)).json()).ownershipToken,
    };
    for (let i = 0; i < 2; i++)
      inboxReplyResponseSchema.parse(
        await (await POST(req(reply), ctx)).json()
      );
    expect((await thread()).length).toBe(4);
    expect((await shop.poll())?.messages.map((x) => x.text)).toEqual([
      reply.content,
    ]);
    const snapshot = async () =>
      inboxThreadResponseSchema.parse(await (await GET(req(), ctx)).json());
    const previousRead = (await snapshot()).ownershipToken;
    const resume = make();
    expect((await resume.poll())?.messages.length).toBe(4);
    await resume.request(ai, [{ role: 'user', content: 'Thanks' }]);
    const notificationB = (await snapshot()).ownershipToken;
    expect(ai).toHaveBeenCalledOnce();
    expect(m.push).toHaveBeenCalledOnce();
    expect(
      (await markRead(req({ ownershipToken: previousRead }), ctx)).status
    ).toBe(200);
    expect(
      (
        await POST(
          req({ content: 'Reply to previous', ownershipToken: previousRead }),
          ctx
        )
      ).status
    ).toBe(200);
    expect((await (await count(req())).json()).count).toBe(1);
    const refreshed = await snapshot();
    expect(refreshed.conversation.unreadCount).toBe(1);
    expect(refreshed.conversation).toMatchObject({
      needsReply: true,
      waitingSince: refreshed.messages.at(-2)?.createdAt,
    });
    expect((await PATCH(req({ status: 'resolved' }), ctx)).status).toBe(409);
    expect(
      (await markRead(req({ ownershipToken: refreshed.ownershipToken }), ctx))
        .status
    ).toBe(200);
    expect((await snapshot()).conversation.unreadCount).toBe(0);
    const close = (receipt?: string) => {
      const request = req({ status: 'resolved' });
      if (receipt) request.headers.set('x-inbox-ownership-token', receipt);
      return PATCH(request, ctx);
    };
    expect((await close(previousRead)).status).toBe(409);
    expect((await close()).status).toBe(409);
    expect((await thread()).length).toBe(6);
    expect(
      (
        await POST(
          req({ content: 'Welcome', ownershipToken: notificationB }),
          ctx
        )
      ).status
    ).toBe(200);
    expect((await (await count(req())).json()).count).toBe(0);
    expect((await close(refreshed.ownershipToken)).status).toBe(200);
    const duplicate = await send(
      send.mock.calls.find(([cmd]) => cmd.op === 'send')?.[0] ?? {
        op: 'invalid',
      }
    );
    expect((await duplicate.json()).closed).toBe(false);
    expect((await resume.poll())?.messages.map((x) => x.text)).toEqual([
      'Reply to previous',
      'Welcome',
    ]);
    expect(key).toBe('');
    ai.mockResolvedValueOnce(new Response('back online'));
    expect(await (await resume.request(ai, history)).text()).toBe(
      'back online'
    );
    expect((await (await count(req())).json()).count).toBe(0);
    // Six shoppers share one store while the external inbox is still down.
    m.bound = true;
    const sessions = Array.from({ length: 6 }, (_, index) => ({
      token: crypto.randomUUID() + crypto.randomUUID(),
      messages: [{ role: 'user', content: `Question ${index}` }],
      op: 'start',
    }));
    await Promise.all(
      sessions.map(async (command) => {
        expect((await humanRequest(req(), command)).status).toBe(200);
      })
    );
    expect((await (await count(req())).json()).count).toBe(6);
    for (const session of sessions) {
      const page = await humanRequest(req(), {
        op: 'poll',
        token: session.token,
        after: 0,
      });
      expect(
        (await page.json()).messages.map((item: { text: string }) => item.text)
      ).toEqual([session.messages[0].content]);
    }
    const waiting = async () =>
      inboxConversationsResponseSchema.parse(
        await (
          await list(new NextRequest('https://demo.test/?view=needs_reply'))
        ).json()
      ).conversations;
    const original = (await waiting()).find(
      (c) => c.lastMessage?.text === 'Question 0'
    );
    expect(original?.waitingSince).toBeTruthy();
    const long = {
      op: 'send',
      token: sessions[0].token,
      clientMessageId: crypto.randomUUID(),
      messages: [{ role: 'user', content: 'x'.repeat(2500) }],
    };
    await humanRequest(req(), long);
    const first = m.push.mock.lastCall?.[0].directMessageId;
    expect(first).toBeGreaterThan(0);
    await humanRequest(req(), long);
    expect(m.push.mock.lastCall?.[0].directMessageId).toBe(first);
    expect(
      (await waiting()).find((c) => c.id === original?.id)?.waitingSince
    ).toBe(original?.waitingSince);
    for (let i = 0; i < 45; i++)
      await humanRequest(req(), {
        ...sessions[0],
        token: crypto.randomUUID() + crypto.randomUUID(),
      });
    const firstPage = await waiting();
    expect(firstPage).toHaveLength(50);
    const secondPage = inboxConversationsResponseSchema.parse(
      await (
        await list(
          new NextRequest('https://demo.test/?view=needs_reply&page=2')
        )
      ).json()
    ).conversations;
    expect(new Set([...firstPage, ...secondPage].map((c) => c.id)).size).toBe(
      51
    );
  } finally {
    await db.end();
    vi.unstubAllEnvs();
  }
});
