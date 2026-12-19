import { expect, it, vi } from 'vitest';
import { humanChat } from './human-chat';

const headers = {
  'x-baci-santa-merchant-slug': 'shop',
  'x-baci-chat-fallback': 'static',
};
const latest = [{ role: 'user', content: 'Private follow up' }];

it('lets the shopper explicitly reset an unreachable session', async () => {
  const save = vi.fn();
  const chat = humanChat({
    slug: 'shop',
    load: () => 'saved',
    save,
    uuid: () => crypto.randomUUID(),
    send: async () => new Response(null, { status: 503 }),
  });
  await expect(chat.poll()).rejects.toThrow();
  expect(chat.active()).toBe(true);
  await chat.reset();
  expect(save).toHaveBeenCalledWith('');
  expect(chat.active()).toBe(false);
});
it('warns before resuming AI when a closed session cannot be replaced', async () => {
  const ai = vi.fn();
  const chat = humanChat({
    slug: 'shop',
    load: () => 'saved',
    save: vi.fn(),
    uuid: () => crypto.randomUUID(),
    send: async ({ op }) =>
      op === 'start'
        ? new Response(null, { status: 429 })
        : Response.json({ closed: true, messages: [] }, { headers }),
  });
  const reply = await chat.request(ai, latest);
  expect(await reply.text()).toMatch(/not sent.*AI assistant/);
  expect(ai).not.toHaveBeenCalled();
  expect(chat.active()).toBe(false);
});
it('preserves the first transfer when only the retry is refused', async () => {
  let saved = '';
  const send = vi
    .fn()
    .mockRejectedValueOnce(Error('lost'))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(
      Response.json(
        {
          closed: false,
          messages: [{ id: 5, text: 'Hello', sender: 'store' }],
        },
        { headers }
      )
    );
  const chat = humanChat({
    slug: 'shop',
    load: () => saved,
    save: (v) => {
      saved = v;
    },
    uuid: () => crypto.randomUUID(),
    send,
  });
  await chat.request(
    async () => new Response('Contact store', { headers }),
    latest
  );
  expect(saved).toHaveLength(72);
  expect((await chat.poll())?.messages[0].text).toBe('Hello');
  expect(send.mock.calls[2][0].token).toBe(send.mock.calls[0][0].token);
});

it('restores the pending transcript before a staff follow-up after a missing transfer', async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(
      Response.json({ missing: true }, { headers, status: 404 })
    )
    .mockImplementation(async () =>
      Response.json({ closed: false, messages: [] }, { headers })
    );
  const chat = humanChat({
    slug: 'shop',
    load: () => '',
    save: vi.fn(),
    uuid: () => crypto.randomUUID(),
    send,
  });
  const history = [{ role: 'user', content: 'Original request' }];
  const ai = vi.fn(async () => new Response('Contact store', { headers }));
  await chat.request(ai, history);
  await chat.request(ai, latest);
  expect(ai).toHaveBeenCalledOnce();
  expect(
    send.mock.calls.filter(([c]) => c.op === 'start')[1]?.[0].messages
  ).toEqual(history);
  expect(send.mock.lastCall?.[0]).toMatchObject({
    op: 'send',
    messages: latest,
  });
});

it('does not silently release the shopper to AI on throttled replay', async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(
      Response.json({ missing: true }, { headers, status: 404 })
    )
    .mockResolvedValueOnce(new Response(null, { status: 429 }));
  const chat = humanChat({
    slug: 'shop',
    load: () => '',
    save: vi.fn(),
    uuid: () => crypto.randomUUID(),
    send,
  });
  await chat.request(
    async () => new Response('Contact store', { headers }),
    latest
  );
  await expect(chat.poll()).rejects.toThrow();
  expect(chat.active()).toBe(true);
});
it('sends an explicit support control to staff with history even if no assistant is configured', async () => {
  const ai = vi.fn().mockResolvedValue(new Response('Use the contact page'));
  const send = vi
    .fn()
    .mockResolvedValue(
      Response.json(
        { closed: false, messages: [] },
        { headers: { 'x-baci-santa-merchant-slug': 'store' } }
      )
    );
  const chat = humanChat({
    slug: 'store',
    load: () => '',
    save: vi.fn(),
    uuid: () => crypto.randomUUID(),
    send,
  });
  const history = [
    { role: 'user', content: 'My question' },
    { role: 'assistant', content: 'Can I help?' },
    { role: 'user', content: 'Contact support' },
  ];
  await chat.request(ai, history, 'staff');
  expect(ai).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0]?.[0]).toMatchObject({
    op: 'start',
    messages: history,
  });
  expect(chat.active()).toBe(true);
});
