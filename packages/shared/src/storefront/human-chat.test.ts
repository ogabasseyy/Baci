import { expect, it, vi } from 'vitest';
import { humanChat } from './human-chat';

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
