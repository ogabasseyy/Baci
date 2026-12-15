import { afterEach, expect, it, vi } from 'vitest';
import { requestOgabasseyChatReply } from './request-ogabassey-chat-reply';
import { DEFAULT_OGABASSEY_CHAT_GREETING as text } from './types';
afterEach(() => vi.unstubAllGlobals());
it('keeps the local welcome screen out of the shopping transcript without hiding a real checkout prompt', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(
      new Response('ok', {
        headers: { 'x-baci-santa-merchant-slug': 'ogabassey' },
      })
    );
  vi.stubGlobal('fetch', fetcher);
  const greeting = {
    role: 'model' as const,
    text,
    localGreeting: true as const,
  };
  await requestOgabasseyChatReply(
    false,
    [
      greeting,
      { role: 'user', text: 'iPhone 12' },
      { role: 'model', text: 'Which payment method do you want?' },
    ],
    'Blue please',
    'ogabassey'
  );
  expect(
    JSON.parse(fetcher.mock.calls[0][1].body).messages.map(
      (m: { content: string }) => m.content
    )
  ).toEqual(['iPhone 12', 'Which payment method do you want?', 'Blue please']);
});
