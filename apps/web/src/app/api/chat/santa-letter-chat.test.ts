import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { storefrontAgentUiContract } from '@/schemas/storefront-agent-ui-contract';
import { tryOgabasseyPhoneResponse } from './ogabassey-phone-response';

const generate = vi.hoisted(() => vi.fn());
vi.mock('@/ai/generate-object-with-chain', () => ({
  generateObjectWithChain: generate,
}));
vi.mock('@/lib/ekaette-shopping/admit-paid-phone-shopping', () => ({
  admitPaidPhoneShopping: async () => true,
}));
vi.mock('./ogabassey-model-providers', () => ({
  getOgabasseyPreferredProviders: () => [{ name: 'openai:test' }],
  OGABASSEY_MODEL_PROVIDER_OPTIONS: {},
}));
const tenant = {
  merchantId: 'merchant',
  merchantSlug: 'ogabassey',
  currencyCode: 'NGN',
} as AgenticChatTenant;
const question = 'Abeg how person fit join this Santa thing?';
const plan = { intent: 'offer', targets: [], budget: null, priority: null };
function ask(
  content = question,
  enabled = true,
  history: { role: 'user' | 'assistant'; content: string }[] = [],
  store = tenant
) {
  return tryOgabasseyPhoneResponse(
    new Request('https://ogabassey.com/api/chat', {
      headers: {
        Accept: storefrontAgentUiContract.mediaType,
        [storefrontAgentUiContract.santaLetterHeader]: enabled ? '1' : '0',
      },
    }),
    [...history, { role: 'user', content }],
    store,
    11000
  );
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-13T08:00Z'));
  generate.mockReset().mockResolvedValue({
    object: { ...plan, santaLetter: { topic: 'join', language: 'pcm' } },
  });
});
afterEach(() => {
  vi.useRealTimers();
});
it('routes Pidgin through the existing planner once and offers only a draft before Christmas', async () => {
  const response = await ask();
  expect(generate).toHaveBeenCalledTimes(1);
  const { system, prompt, schema } = generate.mock.calls[0][0];
  expect(system).toContain('Nigerian Pidgin');
  expect(prompt).toContain(question);
  expect(
    schema.safeParse({
      ...plan,
      santaLetter: { topic: 'join', language: 'pcm' },
    }).success
  ).toBe(true);
  expect(
    schema.safeParse({
      ...plan,
      santaLetter: { topic: 'send', language: 'pcm', url: 'bad' },
    }).success
  ).toBe(false);
  expect(response?.headers.get(storefrontAgentUiContract.actionHeader)).toBe(
    storefrontAgentUiContract.writeSantaLetter
  );
  expect(response?.headers.get('x-baci-santa-merchant-slug')).toBe('ogabassey');
  expect(await response?.json()).toEqual({
    version: 1,
    events: [],
    text: expect.stringMatching(/fit.*Save draft.*25.*31 December/s),
  });
});
it('uses recent safe context for an indirect follow-up and keeps the challenge optional', async () => {
  generate.mockResolvedValueOnce({
    object: {
      ...plan,
      santaLetter: { topic: 'savings', language: 'pcm', followUp: true },
    },
  });
  const response = await ask('Even if I never start?', true, [
    { role: 'user', content: 'My email is x@example.com' },
    { role: 'user', content: question },
    {
      role: 'assistant',
      content:
        'You fit write me a letter. Tap “Save draft” now. Come back from 25 to 31 December make you send am yourself.',
    },
  ]);
  const { prompt } = generate.mock.calls[0][0];
  expect(prompt).toContain('You fit write me a letter.');
  expect(prompt).not.toContain('x@example.com');
  const text = (await response?.json())?.text;
  expect(text).toMatch(/no need.*save.*every day/is);
  expect(text).not.toContain('December');
  expect(response?.headers.get(storefrontAgentUiContract.actionHeader)).toBe(
    storefrontAgentUiContract.writeSantaLetter
  );
});
it('uses Lagos midnight and a grounded example when sending opens', async () => {
  vi.setSystemTime(new Date('2026-12-24T23:00Z'));
  generate.mockResolvedValueOnce({
    object: { ...plan, santaLetter: { topic: 'example', language: 'en' } },
  });
  const response = await ask('What would you write if it were you?');
  const text = (await response?.json())?.text;
  expect(text).toMatch(/Dear Santa.*Send to Santa.*31 December/s);
  expect(text).not.toMatch(/Save draft/);
});
it.each([
  'off',
  'disabled',
  'other store',
])('keeps the planner and action scoped (%s)', async (scope) => {
  if (scope === 'off') vi.setSystemTime(new Date('2026-12-31T23:00Z'));
  const response = await ask(
    question,
    scope !== 'disabled',
    [],
    scope === 'other store' ? { ...tenant, merchantSlug: 'another' } : tenant
  );
  expect(generate.mock.calls[0][0].system).not.toContain('santaLetter');
  expect(response).toBeNull();
});
it('never overrides a service decision even with stray letter metadata', async () => {
  generate.mockResolvedValueOnce({
    object: {
      ...plan,
      intent: 'orders',
      santaLetter: { topic: 'join', language: 'en' },
    },
  });
  const response = await ask('Santa, where is my order?');
  expect(response?.headers.has(storefrontAgentUiContract.actionHeader)).toBe(
    false
  );
  expect((await response?.json())?.text).toContain('account orders');
});
it('leaves bargaining without letter intent alone', async () => {
  generate.mockResolvedValueOnce({ object: plan });
  expect(await ask('Can you reduce the price?')).toBeNull();
});

it('answers privacy questions without suggesting the shopper send personal details', async () => {
  generate.mockResolvedValueOnce({
    object: { ...plan, santaLetter: { topic: 'privacy', language: 'en' } },
  });
  const response = await ask('What details should I leave out of the letter?');
  expect(response?.headers.has(storefrontAgentUiContract.actionHeader)).toBe(
    false
  );
  expect((await response?.json())?.text).toContain('Leave out');
});
it('adapts an example to the reason for the wish', async () => {
  generate.mockResolvedValueOnce({
    object: {
      ...plan,
      santaLetter: { topic: 'example', language: 'pcm', exampleFor: 'work' },
    },
  });
  const response = await ask('How I go explain say na for my business?');
  expect((await response?.json())?.text).toContain('customers');
});
