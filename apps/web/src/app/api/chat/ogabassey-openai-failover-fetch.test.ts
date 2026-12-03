import { afterEach, expect, it, vi } from 'vitest';
import { createOpenAIFailoverFetch } from './ogabassey-openai-failover-fetch';

afterEach(() => {
  vi.unstubAllGlobals();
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
