import { afterEach, expect, it, vi } from 'vitest';
import { requestOgabasseyChatReply } from '@/components/storefront/ogabassey/components/chat/request-ogabassey-chat-reply';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { agenticChatRequestSchema } from '@/schemas/agentic-chat-request';
import { tryOgabasseyPreferredResponse } from './ogabassey-preferred-response';

const mocks = vi.hoisted(() => ({ pilot: vi.fn(), local: vi.fn() }));
vi.mock('./ogabassey-vps-chat', () => ({ tryOgabasseyVpsChat: mocks.pilot }));
vi.mock('./ogabassey-phone-response', () => ({
  tryOgabasseyPhoneResponse: mocks.local,
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
it.each([
  'true',
  'false',
])('retains the entire API window on local fallback with the direct widget flag %s', async (flag) => {
  vi.stubEnv('NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT', flag);
  const tenant = { merchantSlug: 'ogabassey' } as AgenticChatTenant;
  const history = Array.from({ length: 60 }, (_, i) => ({
    role: i % 2 ? ('model' as const) : ('user' as const),
    text: i === 11 ? 'The original phone was an iPhone 11.' : `Message ${i}`,
  }));
  mocks.pilot.mockResolvedValue(null);
  mocks.local.mockResolvedValue(
    new Response('iPhone 11', {
      headers: { 'x-baci-santa-merchant-slug': 'ogabassey' },
    })
  );
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const req = new Request('https://ogabassey.com/api/chat', init);
    const { messages } = agenticChatRequestSchema.parse(
      await req.clone().json()
    );
    return tryOgabasseyPreferredResponse(
      req,
      messages,
      tenant,
      'auto',
      () => 24000
    );
  });
  const question = 'What was my original choice?';
  const answer = await requestOgabasseyChatReply(
    false,
    history,
    question,
    'ogabassey'
  );
  expect(answer.text).toBe('iPhone 11');
  expect(mocks.pilot).not.toHaveBeenCalled();
  const messages = mocks.local.mock.calls[0]?.[1];
  expect(messages).toHaveLength(50);
  expect(messages[0]).toEqual({ role: 'assistant', content: history[11].text });
  expect(messages.at(-1)).toEqual({ role: 'user', content: question });
});
it('does not forward a bare correction to a checkout contact prompt to either shopping backend', async () => {
  const response = await tryOgabasseyPreferredResponse(
    new Request('https://ogabassey.com/api/chat'),
    [
      { role: 'assistant', content: 'Please enter your full name.' },
      { role: 'user', content: 'Ada' },
      { role: 'user', content: 'Ada Okafor' },
    ],
    { merchantSlug: 'ogabassey' } as AgenticChatTenant,
    'auto',
    () => 15000
  );
  expect(mocks.local).not.toHaveBeenCalled();
  expect(mocks.pilot).not.toHaveBeenCalled();
  expect(await response?.text()).not.toContain('Ada');
});
