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
const welcome =
  'You fit tell me wetin you want here. Tap “Write my letter”, then “Save draft”. Come back from 25 to 31 December to send am.';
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
    object: {
      ...plan,
      santaLetter: { topic: 'join', language: 'pcm', reply: welcome },
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
});
it('routes Pidgin through the existing planner once and offers only a draft before Christmas', async () => {
  const response = await ask();
  expect(generate).toHaveBeenCalledTimes(1);
  const options = generate.mock.calls[0][0];
  expect(options.perProviderTimeoutMs).toBe(options.overallTimeoutMs);
  const { system, prompt, schema } = generate.mock.calls[0][0];
  expect(system).toContain('Nigerian Pidgin');
  expect(prompt).toContain(question);
  expect(system).toContain('Save draft');
  expect(system).toContain('No deposit');
  expect(
    schema.safeParse({
      ...plan,
      santaLetter: { topic: 'join', language: 'pcm' },
    }).success
  ).toBe(false);
  expect(
    schema.safeParse({
      ...plan,
      santaLetter: { topic: 'join', language: 'pcm', reply: welcome },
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
    text: welcome,
  });
});
it('uses recent safe context for an indirect follow-up and keeps the challenge optional', async () => {
  generate.mockResolvedValueOnce({
    object: {
      ...plan,
      santaLetter: {
        topic: 'savings',
        language: 'pcm',
        reply:
          'You no need to save before you write me. We start the Savings Challenge so when you save small small every day, e go show me say you dey make steady effort.',
      },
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
  const { prompt, system } = generate.mock.calls[0][0];
  expect(system).toContain(
    'why we introduced the optional Santa Savings Challenge'
  );
  expect(system).toMatch(/a little every day.*diligence/i);
  expect(system).toContain('Stay in everyday Pidgin');
  expect(system).toContain('an unfunded wallet');
  expect(prompt).toContain('You fit write me a letter.');
  expect(prompt).not.toContain('x@example.com');
  const text = (await response?.json())?.text;
  expect(text).toMatch(
    /no need.*Savings Challenge.*every day.*steady effort/is
  );
  expect(text).not.toContain('December');
  expect(response?.headers.get(storefrontAgentUiContract.actionHeader)).toBe(
    storefrontAgentUiContract.writeSantaLetter
  );
});
it('uses Lagos midnight and a grounded example when sending opens', async () => {
  vi.setSystemTime(new Date('2026-12-24T23:00Z'));
  generate.mockResolvedValueOnce({
    object: {
      ...plan,
      santaLetter: {
        topic: 'example',
        language: 'en',
        reply:
          '“Dear Santa, a tablet would help me study.” Tap Send to Santa by 31 December.',
      },
    },
  });
  const response = await ask('What would you write if it were you?');
  const text = (await response?.json())?.text;
  expect(text).toMatch(/Dear Santa.*Send to Santa.*31 December/s);
  expect(text).not.toMatch(/Save draft/);
  expect(generate.mock.calls[0][0].system).toContain('Sending is open');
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
    object: {
      ...plan,
      santaLetter: {
        topic: 'privacy',
        language: 'en',
        reply: 'Leave out personal information. Your story is enough.',
      },
    },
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
      santaLetter: {
        topic: 'example',
        language: 'pcm',
        reply:
          'Dear Santa, I dey sell shoes. Better camera go help my customers see the colours.',
      },
    },
  });
  const response = await ask('How I go explain say na for my business?');
  expect((await response?.json())?.text).toContain('customers');
});

it('keeps the model’s individual answers even for identical topics in the same language', async () => {
  for (const reply of [
    'You can start with what you need for class.',
    'Tell me what you want to make with your laptop.',
  ]) {
    generate.mockResolvedValueOnce({
      object: {
        ...plan,
        santaLetter: { language: 'en', topic: 'writing', reply },
      },
    });
    const response = await ask('What should I put in it?');
    expect((await response?.json())?.text).toBe(reply);
  }
});
it.each([
  'Sending is open. Tap “Write my letter” to send your letter.',
  'I will give you a free phone.',
  'I go give you the phone.',
  'You cannot write a letter until you save.',
  'You no fit write me unless you fund your wallet.',
  'Save first before you write me.',
  'You need to save 80% first.',
  'You must join the Savings Challenge first.',
  'I promise you a free phone.',
  'Your gift is guaranteed.',
  'You have to save before writing.',
  'You must pay a deposit.',
  'Na must to save first.',
  'You can send me your letter now.',
  'The letter will be sent tomorrow.',
  'Send me your bank details.',
  'I will grant your wish.',
  'Your wallet balance is visible to me.',
  'Tap Send to Santa now.',
  'You can send it today.',
  'Send am now.',
  'Your draft will send automatically.',
  'Send me your PIN.',
  'Visit https://example.org to send your wish.',
  'ACTION:ADD_TO_CART',
  'Send your letter on 24 December.',
])('does not relay unsafe or misleading model output: %s', async (reply) => {
  generate.mockResolvedValueOnce({
    object: { ...plan, santaLetter: { language: 'en', topic: 'join', reply } },
  });
  const result = await ask();
  const text = (await result?.json())?.text;
  expect(text).not.toBe(reply);
  expect(text).toContain('Write my letter');
});

it.each([
  ['2026-12-13', '25 to 31 December'],
  ['2026-12-25', '31 December'],
])('gives correct dates even when rejecting a timing answer on %s', async (day, expected) => {
  vi.setSystemTime(new Date(day));
  generate.mockResolvedValueOnce({
    object: {
      ...plan,
      santaLetter: {
        language: 'pcm',
        topic: 'timing',
        reply: 'Send am on 24 December.',
      },
    },
  });
  const result = await ask('When I fit send am?');
  expect((await result?.json())?.text).toContain(expected);
});
it('preserves an explicit privacy warning', async () => {
  const reply = 'Please do not include your phone number or address.';
  generate.mockResolvedValueOnce({
    object: {
      ...plan,
      santaLetter: { language: 'en', topic: 'privacy', reply },
    },
  });
  const result = await ask('Should I add contact details?');
  expect((await result?.json())?.text).toBe(reply);
});
