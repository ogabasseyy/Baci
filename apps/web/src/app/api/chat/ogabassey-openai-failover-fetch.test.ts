import { afterEach, expect, it, vi } from 'vitest';
import { logger } from '@/lib/logger';
import { createOpenAIFailoverFetch } from './ogabassey-openai-failover-fetch';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('replays a Request body and preserves its headers with the backup key', async () => {
  const primaryKey = 'test-primary';
  const backupKey = 'test-backup';
  const body = JSON.stringify({ input: 'Hi Ekaette!' });
  const input = new Request('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${primaryKey}`,
      'Content-Type': 'application/json',
    },
    body,
  });
  const requests: Array<{
    authorization: string | null;
    body: string;
    contentType: string | null;
  }> = [];
  const fetchMock = vi.fn<typeof fetch>(async (target, init) => {
    const request = new Request(target, init);
    requests.push({
      authorization: request.headers.get('authorization'),
      body: await request.text(),
      contentType: request.headers.get('content-type'),
    });
    return new Response(null, { status: requests.length === 1 ? 401 : 200 });
  });
  vi.stubGlobal('fetch', fetchMock);

  const response = await createOpenAIFailoverFetch(backupKey)(input);

  expect(response.ok).toBe(true);
  expect(requests).toEqual(
    [primaryKey, backupKey].map((key) => ({
      authorization: `Bearer ${key}`,
      body,
      contentType: 'application/json',
    }))
  );
});

it('logs the skip without retrying a streaming request body', async () => {
  const debug = vi.spyOn(logger, 'debug');
  const fetchMock = vi.fn<typeof fetch>(
    async () => new Response(null, { status: 401 })
  );
  vi.stubGlobal('fetch', fetchMock);
  const body = new ReadableStream({
    start(controller) {
      controller.close();
    },
  });

  const response = await createOpenAIFailoverFetch('test-backup')(
    'https://api.openai.com/v1/responses',
    { method: 'POST', body }
  );

  expect(response.status).toBe(401);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(debug).toHaveBeenCalledWith(
    expect.objectContaining({
      event: 'ogabassey_openai_key_failover_skipped',
      reason: 'non_replayable_body',
    })
  );
});

it.each([
  'credit_balance_exhausted',
  'insufficient_quota',
  'rate_limit_exceeded',
])('isolates and expires confirmed billing failures (%s)', async (code) => {
  const sent: string[] = [];
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (_, init) => {
      sent.push(new Headers(init?.headers).get('authorization') ?? '');
      return sent.length === 1
        ? Response.json({ error: { code } }, { status: 429 })
        : new Response('ok');
    })
  );
  const turn = (key = code) =>
    createOpenAIFailoverFetch('alternate')(
      'https://api.openai.com/v1/responses',
      { headers: { authorization: `Bearer ${key}` } }
    );
  await turn();
  await turn();
  await turn('rotated');
  vi.mocked(Date.now).mockReturnValue(now + 601000);
  await turn();
  expect(sent).toEqual(
    [
      code,
      'alternate',
      code === 'rate_limit_exceeded' ? code : 'alternate',
      'rotated',
      code,
    ].map((k) => `Bearer ${k}`)
  );
});
it('checks a cold primary once while concurrent requests keep separate payloads', async () => {
  const keys: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (_, init) => {
      const key = new Headers(init?.headers).get('authorization') ?? '';
      keys.push(key);
      if (key === 'Bearer cold')
        return Response.json(
          { error: { code: 'credit_balance_exhausted' } },
          { status: 429 }
        );
      return new Response(String(init?.body));
    })
  );
  const replies = await Promise.all(
    ['one', 'two', 'three'].map(async (body) => {
      const response = await createOpenAIFailoverFetch('warm')(
        'https://api.openai.com/v1/responses',
        { method: 'POST', headers: { authorization: 'Bearer cold' }, body }
      );
      return response.text();
    })
  );
  expect(replies).toEqual(['one', 'two', 'three']);
  expect(keys.filter((k) => k === 'Bearer cold')).toHaveLength(1);
});
