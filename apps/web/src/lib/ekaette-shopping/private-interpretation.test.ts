import { generateKeyPairSync, verify } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { interpretPrivately } from './private-interpretation';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const merchantId = 'fceb64ff-2b81-4967-bdb3-f1211c466733';
const frame = {
  action: 'recommend' as const,
  priority: 'battery' as const,
  subject: null,
};
const text = 'My work takes me away from electricity for an entire shift.';
function setup() {
  vi.stubEnv(
    'EKAETTE_PRIVATE_SIGNING_KEY',
    privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
  );
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', request);
  return request;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it('signs the current message for each trusted merchant without other context', async () => {
  const request = setup();
  for (const id of [merchantId, crypto.randomUUID()]) {
    request.mockResolvedValueOnce(Response.json(frame));
    expect(
      await interpretPrivately(id, text, new AbortController().signal)
    ).toEqual(frame);
    const [url, init] = request.mock.lastCall ?? [];
    expect(url).toBe('https://api.ekaette.site/api/v1/private/interpret');
    expect(init?.redirect).toBe('error');
    const h = new Headers(init?.headers);
    expect(JSON.parse(String(init?.body))).toEqual({
      merchantId: id,
      text,
      task: 'frame',
    });
    expect(
      verify(
        null,
        Buffer.from(`baci.private.v1.${h.get('x-baci-time')}.${init?.body}`),
        publicKey,
        Buffer.from(h.get('x-baci-signature') ?? '', 'hex')
      )
    ).toBe(true);
  }
});
it('abstains on outage, private messages, unknown labels and extra fields', async () => {
  const request = setup();
  request
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json({ priority: 'charge' }))
    .mockResolvedValueOnce(Response.json({ priority: 'battery', text }));
  for (let i = 0; i < 4; i++)
    expect(
      await interpretPrivately(merchantId, text, new AbortController().signal)
    ).toBeUndefined();
});

it.each([
  ['I just paid', '₦400k'],
  ['My account is locked'],
  ['I need help with checkout for my phone'],
  ['Where is my order?'],
])('does not dispatch a protected exchange starting with %s', async (...values) => {
  const request = setup();
  const { privateAdvice } = await import('./private-interpretation');
  await privateAdvice(
    merchantId,
    values.map((content) => ({ role: 'user', content })),
    new AbortController().signal
  );
  expect(request).not.toHaveBeenCalled();
});
it.each([
  'Please email me at shopper@example.org.',
  'My seed phrase contains apple orange green blue silver gold midnight coral mint pink white black.',
  'Riverside. 1024.',
  ...['?', '.', '', ',', ';', '!'].map(
    (separator) => `${separator} hit me up on kik midnight`
  ),
  ...['midnight', 'coral', 'silver', 'skits', 'battery', 'camera'].map(
    (name) => `I'm ${name} on kik.`
  ),
  'my kik? midnight.',
  'kik user is midnight.',
])('isolates mixed shopping input from the advisory return value %s', async (note) => {
  const request = setup();
  request.mockResolvedValueOnce(Response.json(frame));
  const { privateAdvice } = await import('./private-interpretation');
  const result = await privateAdvice(
    merchantId,
    [{ role: 'user', content: `Which phone should I buy? ${note}` }],
    new AbortController().signal
  );
  expect(result).toEqual(frame);
  expect(request).toHaveBeenCalledOnce();
  expect(request.mock.calls[0][0]).toBe(
    'https://api.ekaette.site/api/v1/private/interpret'
  );
});
it.each([
  'AutoCAD',
  'Photoshop',
])('preserves primary workload and earlier turns for %s', async (name) => {
  const { withAdvice } = await import('./private-interpretation');
  const original = [
    { role: 'assistant' as const, content: 'Which software?' },
    { role: 'user' as const, content: `I need a laptop for ${name}` },
  ];
  const result = withAdvice(original, {
    priority: 'performance',
    action: 'recommend',
    subject: null,
  });
  expect(result[0]).toEqual(original[0]);
  expect(result[1].content).toContain(name);
  expect(result[1].content).toContain('performance');
});
it('allows only a bounded semantic decision back from the isolated worker', async () => {
  const request = setup();
  const { privateAdvice } = await import('./private-interpretation');
  const messages = [
    { role: 'assistant' as const, content: 'Earlier context private to Baci.' },
    {
      role: 'user' as const,
      content: "Which phone should I buy, my kik's midnight.",
    },
  ];
  const sample = { action: 'recommend', priority: 'camera', subject: null };
  request
    .mockResolvedValueOnce(Response.json(sample))
    .mockResolvedValueOnce(Response.json({ ...sample, extra: 'midnight' }));
  expect(
    await privateAdvice(merchantId, messages, new AbortController().signal)
  ).toEqual(sample);
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({
    merchantId,
    task: 'frame',
    text: messages[1].content,
  });
  expect(
    await privateAdvice(merchantId, messages, new AbortController().signal)
  ).toBeUndefined();
});
it.each([
  'What is the status of my payment?',
  'What was debited from my account?',
])('keeps protected workflows on Baci even during an active shopping decision %s', async (content) => {
  const request = setup();
  const { privateAdvice } = await import('./private-interpretation');
  await privateAdvice(
    merchantId,
    [{ role: 'user', content }],
    new AbortController().signal,
    { version: 1, targets: [], budget: null, coaching: { priority: 'camera' } }
  );
  expect(request).not.toHaveBeenCalled();
});

it.each([
  true,
  false,
])('shares one private decision across planner and fallback including outages, available=%s', async (available) => {
  const request = setup();
  request.mockImplementation(async () =>
    available ? Response.json(frame) : new Response(null, { status: 503 })
  );
  const { withPrivateInterpretation, privateAdvice } = await import(
    './private-interpretation'
  );
  const inputs = [
    {
      role: 'user' as const,
      content: 'Which phone will get me through a long shift?',
    },
  ];
  const call = (id: string) =>
    privateAdvice(id, inputs, new AbortController().signal);
  await withPrivateInterpretation(async () => {
    await Promise.all([call(merchantId), call(merchantId)]);
    expect(await call(merchantId)).toEqual(available ? frame : undefined);
    expect(request).toHaveBeenCalledOnce();
    await call(crypto.randomUUID());
    expect(request).toHaveBeenCalledTimes(2);
  });
  await withPrivateInterpretation(() => call(merchantId));
  expect(request).toHaveBeenCalledTimes(3);
});

it.each([
  'I have been feeling depressed lately.',
  'Which phone should I buy? My CVV is 123.',
  'Which phone should I buy? mPIN 1024.',
  'My card was charged twice for an iPhone 13',
  'What is my wallet balance?',
  'midnight',
  'A quiet room away from the pool please',
  'What would suit someone working two shifts?',
  'I transferred 500k for the phone yesterday.',
  'I transferred 5000 for the phone yesterday.',
  'My transfer reference is 48512.',
  'My access code is 4962.',
])('limits untyped input to one current message and respects private abstention: %s', async (content) => {
  const request = setup();
  const { privateAdvice } = await import('./private-interpretation');
  request.mockResolvedValueOnce(new Response(null, { status: 204 }));
  const result = await privateAdvice(
    merchantId,
    [
      { role: 'user', content: 'Which phone should I buy?' },
      { role: 'assistant', content: 'What is important to you?' },
      { role: 'user', content },
    ],
    new AbortController().signal,
    { version: 1, targets: [], budget: null, coaching: { priority: 'battery' } }
  );
  expect(result).toBeUndefined();
  expect(request).toHaveBeenCalledOnce();
  expect(request.mock.calls[0][0]).toBe(
    'https://api.ekaette.site/api/v1/private/interpret'
  );
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({
    merchantId,
    text: content,
    task: 'frame',
  });
});
it.each([
  'Which phone stays charged all day without carrying a power bank?',
  'I need a laptop for AutoCAD',
  'Which phone should I buy? My favourite colour is midnight.',
])('interprets actual product needs on the isolated worker: %s', async (content) => {
  const request = setup();
  request.mockResolvedValueOnce(Response.json(frame));
  const { privateAdvice } = await import('./private-interpretation');
  await privateAdvice(
    merchantId,
    [{ role: 'user', content }],
    new AbortController().signal
  );
  expect(request).toHaveBeenCalledOnce();
});

it.each([
  ['Does the phone you suggested take a memory card?', 'expandable_storage'],
  ['Can I use two lines in this phone?', 'sim'],
  ['How well does this phone hold up in the rain?', 'water_resistance'],
])('uses a closed technical feature in the private shopping response: %s', async (content, priority) => {
  const request = setup();
  const sample = { action: 'technical', priority, subject: null };
  request.mockResolvedValueOnce(Response.json(sample));
  const { privateAdvice } = await import('./private-interpretation');
  const answer = await privateAdvice(
    merchantId,
    [{ role: 'user', content }],
    new AbortController().signal
  );
  expect(answer).toEqual(sample);
});

it('keeps an imperative order reference prompt on Baci', async () => {
  const request = setup();
  const { privateAdvice } = await import('./private-interpretation');
  await privateAdvice(
    merchantId,
    [
      { role: 'assistant', content: 'Please enter your order number.' },
      { role: 'user', content: 'OGB-48291' },
    ],
    new AbortController().signal
  );
  expect(request).not.toHaveBeenCalled();
});

it.each([
  'wireless_charging',
  'nfc',
  'private free text',
])('accepts only registered feature IDs from the worker: %s', async (topic) => {
  const request = setup();
  const sample = { action: 'technical', priority: null, subject: null, topic };
  request.mockResolvedValueOnce(Response.json(sample));
  const { privateAdvice } = await import('./private-interpretation');
  const result = await privateAdvice(
    merchantId,
    [{ role: 'user', content: 'Does it support this feature?' }],
    new AbortController().signal
  );
  expect(result).toEqual(topic === 'private free text' ? undefined : sample);
});
