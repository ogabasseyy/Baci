import { expect, it, vi } from 'vitest';
import { humanChat, storefrontConversation } from './human-chat';

it('bypasses providers for a second message and releases only after the final reply', async () => {
  const json = (value: unknown) =>
    Response.json(value, { headers: { 'x-baci-santa-merchant-slug': 'demo' } });
  const send = vi
    .fn()
    .mockResolvedValueOnce(json({ closed: false, messages: [] }))
    .mockResolvedValueOnce(json({ closed: false, messages: [] }))
    .mockResolvedValueOnce(
      json({
        closed: true,
        messages: [{ sender: 'store', id: 7, text: 'Ready' }],
      })
    );
  const ai = vi.fn().mockResolvedValue(
    new Response('offline', {
      headers: {
        'x-baci-chat-fallback': 'static',
        'x-baci-santa-merchant-slug': 'demo',
      },
    })
  );
  let key = '';
  const chat = humanChat({
    slug: 'demo',
    load: () => key,
    save: (value) => {
      key = value;
    },
    uuid: () => crypto.randomUUID(),
    send,
  });
  const history = [{ role: 'user', content: 'My phone?' }];
  expect(await (await chat.request(ai, history)).text()).toContain('team');
  await chat.request(ai, history);
  expect(ai).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0].messages).toEqual(history);
  expect(send.mock.calls[1][0].op).toBe('send');
  expect((await chat.poll())?.messages[0].text).toBe('Ready');
  expect(key).toBe('');
});

it.each([
  'static',
  'catalog_unavailable',
  'handoff',
])('retries a dropped %s transfer with one key', async (flag) => {
  const headers = {
    'x-baci-santa-merchant-slug': 'hotel',
    'x-baci-chat-fallback': flag,
    'x-baci-shopping-state': 'ek1.00000000-0000-4000-8000-000000000001',
  };
  const send = vi
    .fn()
    .mockRejectedValueOnce(new Error('lost'))
    .mockResolvedValueOnce(
      Response.json({ closed: false, messages: [] }, { headers })
    );
  const client = humanChat({
    slug: 'hotel',
    load: () => '',
    save: vi.fn(),
    uuid: () => crypto.randomUUID(),
    send,
  });
  const response = await client.request(
    async () => new Response('fallback', { headers }),
    [{ role: 'user', content: 'Two rooms please' }]
  );
  expect(await response.text()).toContain('team');
  expect(response.headers.get('x-baci-shopping-state')).toBe(
    headers['x-baci-shopping-state']
  );
  expect(JSON.stringify(send.mock.calls)).not.toContain('ek1.');
  expect(send.mock.calls[0][0]).toEqual(send.mock.calls[1][0]);
});
it('does not claim success if the inbox is unreachable', async () => {
  const chat = humanChat({
    slug: 'test',
    load: () => '',
    save: vi.fn(),
    uuid: () => crypto.randomUUID(),
    send: async () => new Response(null, { status: 503 }),
  });
  await expect(
    chat.request(
      async () => new Response(null, { status: 500 }),
      [{ role: 'user', content: 'Hi' }]
    )
  ).rejects.toThrow();
});

const headers = {
  'x-baci-santa-merchant-slug': 'shop',
  'x-baci-chat-fallback': 'static',
};
const latest = [{ role: 'user', content: 'Private follow up' }];
it('keeps contact guidance if persistence fails', async () => {
  const chat = humanChat({
    slug: 'shop',
    load: () => '',
    save: vi.fn(),
    uuid: () => crypto.randomUUID(),
    send: async () => new Response(null, { status: 503 }),
  });
  expect(
    await (
      await chat.request(
        async () => new Response('Contact store', { headers }),
        latest
      )
    ).text()
  ).toBe('Contact store');
});
it.each([
  'missing',
  'closed',
])('recovers %s support without disclosing the follow up to AI', async (reason) => {
  const ai = vi.fn();
  const send = vi.fn(async ({ op }: { op: string }) => {
    if (op === 'start')
      return Response.json({ closed: false, messages: [] }, { headers });
    if (reason === 'missing')
      return Response.json({ missing: true }, { headers, status: 404 });
    return Response.json(
      {
        closed: true,
        messages:
          op === 'poll' ? [{ sender: 'store', text: 'Bye', id: 10 }] : [],
      },
      { headers }
    );
  });
  const chat = humanChat({
    slug: 'shop',
    load: () => 'old',
    save: vi.fn(),
    uuid: () => crypto.randomUUID(),
    send,
  });
  await chat.request(ai, latest);
  expect(ai).not.toHaveBeenCalled();
  expect(send).toHaveBeenLastCalledWith(
    expect.objectContaining({ op: 'start', messages: latest }),
    expect.any(AbortSignal)
  );
  if (reason === 'closed')
    expect((await chat.poll())?.messages[0].text).toBe('Bye');
});
it('recovers an unacknowledged transfer with one poll at a time', async () => {
  let saved = '';
  const send = vi.fn(async ({ op }: { op: string }) => {
    if (op === 'start') throw Error('lost ack');
    return Response.json(
      {
        closed: true,
        messages: [{ sender: 'store', text: 'Received', id: 2 }],
      },
      { headers }
    );
  });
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
  const [page] = await Promise.all([chat.poll(), chat.poll(), chat.poll()]);
  expect(page?.closed).toBe(true);
  expect(page?.messages[0].text).toBe('Received');
  expect(send.mock.calls.filter(([cmd]) => cmd.op === 'poll')).toHaveLength(1);
  expect(saved).toBe('');
});
it('releases a definitive unconfigured response and accepts recovered AI', async () => {
  const chat = humanChat({
    slug: 'shop',
    load: () => '',
    save: vi.fn(),
    uuid: () => crypto.randomUUID(),
    send: async () =>
      new Response(null, {
        status: 503,
        headers: { ...headers, 'x-baci-support-unavailable': 'unconfigured' },
      }),
  });
  await chat.request(
    async () => new Response('Contact store', { headers }),
    latest
  );
  expect(chat.active()).toBe(false);
  expect(
    await (
      await chat.request(async () => new Response('AI recovered'), latest)
    ).text()
  ).toBe('AI recovered');
});
it('restores all pages before closing the support session', async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json(
        {
          closed: true,
          messages: Array.from({ length: 100 }, (_, id) => ({
            id: id + 1,
            sender: 'customer',
            text: 'prior',
          })),
        },
        { headers }
      )
    )
    .mockResolvedValueOnce(
      Response.json(
        {
          closed: true,
          messages: [{ id: 101, sender: 'store', text: 'Final' }],
        },
        { headers }
      )
    );
  const chat = humanChat({
    slug: 'shop',
    load: () => 'saved',
    save: vi.fn(),
    uuid: () => crypto.randomUUID(),
    send,
  });
  const batch = await chat.poll();
  expect(batch?.messages).toHaveLength(101);
  expect(batch?.closed).toBe(true);
});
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
it('keeps decisions separate from support-only text even after an acknowledgement', () => {
  const reply = {
    role: 'model',
    text: 'handover',
    shoppingState: 'updated',
    supportOnly: true,
  };
  const { previous, transcript } = storefrontConversation(
    [
      { role: 'model', text: 'old', shoppingState: 'old' },
      reply,
      { role: 'model', text: 'Staff response', supportOnly: true },
      { role: 'user', text: 'thanks' },
      { role: 'model', text: 'welcome' },
    ],
    () => false,
    () => false
  );
  expect(previous?.shoppingState).toBe('updated');
  expect(transcript.map((message) => message.text)).toEqual([
    'old',
    'thanks',
    'welcome',
  ]);
});

it('keeps a completed service exchange out of subsequent conversations', () => {
  const result = storefrontConversation(
    [
      { role: 'user', text: 'Where is my order?' },
      {
        role: 'model',
        text: 'Open Orders',
        endsService: true,
        shoppingState: 'finished',
      },
      { role: 'user', text: 'Gaming laptop' },
      { role: 'model', text: 'One item shown', shoppingState: 'catalogue' },
    ],
    () => false,
    () => false
  );
  expect(result.transcript.map((t) => t.text)).toEqual([
    'Gaming laptop',
    'One item shown',
  ]);
  expect(result.previous?.shoppingState).toBe('catalogue');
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
