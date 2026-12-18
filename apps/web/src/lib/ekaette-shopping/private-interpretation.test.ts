import { generateKeyPairSync, verify } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { interpretPrivately } from './private-interpretation';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const merchantId = 'fceb64ff-2b81-4967-bdb3-f1211c466733';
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
    request.mockResolvedValueOnce(Response.json({ priority: 'battery' }));
    expect(
      await interpretPrivately(id, text, new AbortController().signal)
    ).toBe('battery');
    const [url, init] = request.mock.lastCall ?? [];
    expect(url).toBe('https://api.ekaette.site/api/v1/private/interpret');
    expect(init?.redirect).toBe('error');
    const h = new Headers(init?.headers);
    expect(JSON.parse(String(init?.body))).toEqual({ merchantId: id, text });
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

it('projects a buying priority with catalog identifiers only', async () => {
  const request = setup();
  request.mockResolvedValueOnce(Response.json({ priority: 'battery' }));
  const { privateAdvice } = await import('./private-interpretation');
  const brief = await privateAdvice(
    merchantId,
    [
      {
        role: 'user',
        content:
          'Comparing iPhone 13 and iPhone 12 for shift work at Riverside.',
      },
    ],
    new AbortController().signal
  );
  expect(JSON.stringify(brief)).not.toMatch(/1024|Riverside/);
  expect(brief).toMatchObject({
    priority: 'battery',
    models: ['iphone 13', 'iphone 12'],
    capacities: [],
  });
});
it.each([
  ['Which phone should I buy? My CVV is 123.'],
  ['Which phone should I buy? mPIN 1024.'],
  ['I have been feeling depressed lately.'],
  ['Comparing iPhone 13 and iPhone 12 for shift work at Riverside. 1024.'],
  ['My Instagram handle is', 'midnight'],
  ['I just paid', '₦400k'],
])('does not dispatch restricted exchanges starting with %s', async (...values) => {
  const request = setup();
  const { privateAdvice } = await import('./private-interpretation');
  await privateAdvice(
    merchantId,
    values.map((content) => ({ role: 'user', content })),
    new AbortController().signal
  );
  expect(request).not.toHaveBeenCalled();
});
it('preserves the shoppers explicit limits when a label is returned', async () => {
  const request = setup();
  request.mockResolvedValueOnce(Response.json({ priority: 'battery' }));
  const { privateAdvice, adviceQuestion } = await import(
    './private-interpretation'
  );
  const advice = await privateAdvice(
    merchantId,
    [
      {
        role: 'user',
        content:
          'Which new blue phone under ₦300k should I buy for long battery life?',
      },
    ],
    new AbortController().signal
  );
  if (!advice) throw Error('missing advice');
  const question = adviceQuestion(advice);
  expect(question).toContain('new blue phone under ₦300k');
});
it('keeps a recovery phrase private even when every word is a product finish', async () => {
  const request = setup();
  const { privateAdvice } = await import('./private-interpretation');
  await privateAdvice(
    merchantId,
    [
      {
        role: 'user',
        content:
          'Which phone should I buy? My seed phrase contains apple orange green blue silver gold midnight coral mint pink white black.',
      },
    ],
    new AbortController().signal
  );
  expect(request).not.toHaveBeenCalled();
});
it('requires a trusted coaching question before a fragment can be shared', async () => {
  const request = setup();
  const { privateAdvice } = await import('./private-interpretation');
  await privateAdvice(
    merchantId,
    [
      { role: 'assistant', content: 'Your Discord tag please.' },
      { role: 'user', content: 'midnight' },
    ],
    new AbortController().signal,
    {
      version: 1,
      budget: null,
      targets: [],
      coaching: { priority: 'camera', missingDecisionInput: 'candidates' },
    }
  );
  expect(request).not.toHaveBeenCalled();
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
    models: [],
    capacities: [],
    evidence: 'I need a laptop for …',
  });
  expect(result[0]).toEqual(original[0]);
  expect(result[1].content).toContain(name);
  expect(result[1].content).toContain('performance');
});
it.each([
  '?',
  '.',
  '',
  ',',
  ';',
  '!',
])('isolates contact details irrespective of punctuation %s', async (separator) => {
  const request = setup();
  const { privateAdvice } = await import('./private-interpretation');
  const { publicShoppingScope } = await import('./public-shopping-scope');
  const messages = [
    {
      role: 'user' as const,
      content: `Which phone should I buy${separator} hit me up on kik midnight`,
    },
  ];
  await privateAdvice(merchantId, messages, new AbortController().signal);
  expect.soft(request).not.toHaveBeenCalled();
  expect(publicShoppingScope(messages)).toBe(false);
});
it.each([
  'midnight',
  'coral',
  'silver',
  'skits',
  'battery',
  'camera',
])('does not send ambiguous %s where the identifier owner is unknown', async (name) => {
  const request = setup();
  const { privateAdvice } = await import('./private-interpretation');
  const { publicShoppingScope } = await import('./public-shopping-scope');
  const messages = [
    {
      role: 'user' as const,
      content: `Which phone should I buy? I'm ${name} on kik.`,
    },
  ];
  await privateAdvice(merchantId, messages, new AbortController().signal);
  expect.soft(request).not.toHaveBeenCalled();
  expect(publicShoppingScope(messages)).toBe(false);
});
it('isolates unanchored text across the entire request after an unknown reference', async () => {
  const request = setup();
  const { privateAdvice } = await import('./private-interpretation');
  await privateAdvice(
    merchantId,
    [{ role: 'user', content: 'Which phone should I buy? my kik? midnight.' }],
    new AbortController().signal
  );
  expect(JSON.stringify(request.mock.calls)).not.toContain('midnight');
});
it('keeps identity fragments private across separate messages', async () => {
  const request = setup();
  const { privateAdvice } = await import('./private-interpretation');
  const { publicShoppingScope } = await import('./public-shopping-scope');
  const messages = ['Which phone should I buy? my kik', 'midnight'].map(
    (content) => ({ role: 'user' as const, content })
  );
  await privateAdvice(merchantId, messages, new AbortController().signal);
  expect.soft(request).not.toHaveBeenCalled();
  expect(publicShoppingScope(messages)).toBe(false);
});
it('rejects unbound identifiers independently of the speaker and service', async () => {
  const request = setup();
  const { privateAdvice } = await import('./private-interpretation');
  const { publicShoppingScope } = await import('./public-shopping-scope');
  const messages = [
    {
      role: 'user' as const,
      content: 'Which phone should I buy? kik user is midnight.',
    },
  ];
  await privateAdvice(merchantId, messages, new AbortController().signal);
  expect.soft(request).not.toHaveBeenCalled();
  expect(publicShoppingScope(messages)).toBe(false);
});
