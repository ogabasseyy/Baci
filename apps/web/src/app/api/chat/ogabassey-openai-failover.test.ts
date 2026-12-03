import { generateText } from 'ai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '@/lib/logger';
import {
  createOgabasseyOpenAIProvider,
  createOpenAIFailoverFetch,
  getOgabasseyPreferredProviders,
} from './ogabassey-model-providers';

describe('Ogabassey OpenAI key failover', () => {
  const primaryKey = 'test-primary';
  const backupKey = 'test-backup';
  const answer = 'Hi! I can help you shop for phones.';
  const prompt = 'Hi Ekaette!';

  function successResponse() {
    return Response.json({
      id: 'resp_test',
      created_at: 0,
      model: 'gpt-6-luna',
      status: 'completed',
      output: [
        {
          id: 'msg_test',
          type: 'message',
          role: 'assistant',
          status: 'completed',
          content: [{ type: 'output_text', text: answer, annotations: [] }],
        },
      ],
      usage: { input_tokens: 12, output_tokens: 8, total_tokens: 20 },
    });
  }

  function failedResponse(status: number) {
    return Response.json(
      { error: { message: 'OpenAI test failure', type: 'test_error' } },
      { status }
    );
  }

  function sendPrompt(overrideKey?: string, abortSignal?: AbortSignal) {
    const provider = createOgabasseyOpenAIProvider(overrideKey);
    if (!provider) throw new Error('Expected an OpenAI provider');
    return generateText({
      model: provider.responses('gpt-6-luna'),
      prompt,
      abortSignal,
      maxRetries: 0,
    });
  }

  function authorization(init?: RequestInit) {
    return new Headers(init?.headers).get('authorization');
  }

  beforeEach(() => {
    vi.stubEnv('OPENAI_BASE_URL', undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    401, 408, 429, 503,
  ])('uses the backup to answer after a primary HTTP %s without changing the request body', async (status) => {
    vi.stubEnv('OPENAI_API_KEY', primaryKey);
    vi.stubEnv('OPENAI_API_KEY_BACKUP', backupKey);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => failedResponse(status))
      .mockImplementationOnce(async () => successResponse());
    vi.stubGlobal('fetch', fetchMock);

    await expect(sendPrompt()).resolves.toMatchObject({ text: answer });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [[firstUrl, first], [secondUrl, second]] = fetchMock.mock.calls;
    expect(firstUrl).toBe('https://api.openai.com/v1/responses');
    expect(secondUrl).toBe(firstUrl);
    expect(authorization(first)).toBe(`Bearer ${primaryKey}`);
    expect(authorization(second)).toBe(`Bearer ${backupKey}`);
    expect(second?.body).toBe(first?.body);
    expect(second?.signal).toBe(first?.signal);
  });

  it('switches keys after a network failure while the request can still run', async () => {
    vi.stubEnv('OPENAI_API_KEY', primaryKey);
    vi.stubEnv('OPENAI_API_KEY_BACKUP', backupKey);
    const info = vi.spyOn(logger, 'info');
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Test network failure'))
      .mockImplementationOnce(async () => successResponse());
    vi.stubGlobal('fetch', fetchMock);

    await expect(sendPrompt()).resolves.toMatchObject({ text: answer });
    expect(fetchMock.mock.calls.map(([, init]) => authorization(init))).toEqual(
      [`Bearer ${primaryKey}`, `Bearer ${backupKey}`]
    );
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'ogabassey_openai_key_failover',
        primaryFailure: 'transport',
        backupStatus: 200,
      })
    );
  });

  it('does not attempt the backup after the caller cancels', async () => {
    vi.stubEnv('OPENAI_API_KEY', primaryKey);
    vi.stubEnv('OPENAI_API_KEY_BACKUP', backupKey);
    const controller = new AbortController();
    const fetchMock = vi.fn<typeof fetch>().mockImplementationOnce(async () => {
      controller.abort();
      throw new TypeError('Test transport rejected after cancellation');
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      sendPrompt(undefined, controller.signal)
    ).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('logs the primary status when the backup transport also fails', async () => {
    vi.stubEnv('OPENAI_API_KEY', primaryKey);
    vi.stubEnv('OPENAI_API_KEY_BACKUP', backupKey);
    const warn = vi.spyOn(logger, 'warn');
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => failedResponse(401))
      .mockRejectedValueOnce(new TypeError('Test backup network failure'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(sendPrompt()).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'ogabassey_openai_key_failover',
        primaryStatus: 401,
        backupFailure: 'transport',
      })
    );
  });

  it('uses the backup directly when the primary is absent', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY_BACKUP', ` ${backupKey} `);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => successResponse());
    vi.stubGlobal('fetch', fetchMock);

    await expect(sendPrompt()).resolves.toMatchObject({ text: answer });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(authorization(fetchMock.mock.calls[0]?.[1])).toBe(
      `Bearer ${backupKey}`
    );
  });

  it('does not try the backup for a successful primary request', async () => {
    vi.stubEnv('OPENAI_API_KEY', primaryKey);
    vi.stubEnv('OPENAI_API_KEY_BACKUP', backupKey);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => successResponse());
    vi.stubGlobal('fetch', fetchMock);

    await expect(sendPrompt()).resolves.toMatchObject({ text: answer });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(authorization(fetchMock.mock.calls[0]?.[1])).toBe(
      `Bearer ${primaryKey}`
    );
  });

  it('stops after the backup is also rejected and logs both HTTP statuses', async () => {
    const warn = vi.spyOn(logger, 'warn');
    vi.stubEnv('OPENAI_API_KEY', primaryKey);
    vi.stubEnv('OPENAI_API_KEY_BACKUP', backupKey);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => failedResponse(401))
      .mockImplementationOnce(async () => failedResponse(429));
    vi.stubGlobal('fetch', fetchMock);

    await expect(sendPrompt()).rejects.toMatchObject({ statusCode: 429 });
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'ogabassey_openai_key_failover',
        primaryStatus: 401,
        backupStatus: 429,
      })
    );
    expect(fetchMock.mock.calls.map(([, init]) => authorization(init))).toEqual(
      [`Bearer ${primaryKey}`, `Bearer ${backupKey}`]
    );
  });

  it('keeps the backup credential off a custom primary endpoint', async () => {
    vi.stubEnv('OPENAI_BASE_URL', 'https://proxy.example.test/v1');
    vi.stubEnv('OPENAI_API_KEY', primaryKey);
    vi.stubEnv('OPENAI_API_KEY_BACKUP', backupKey);
    const fetchMock = vi.fn<typeof fetch>(async () => failedResponse(401));
    vi.stubGlobal('fetch', fetchMock);

    await expect(sendPrompt()).rejects.toMatchObject({ statusCode: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://proxy.example.test/v1/responses'
    );
    expect(authorization(fetchMock.mock.calls[0]?.[1])).toBe(
      `Bearer ${primaryKey}`
    );
  });

  it('replays a Request body and preserves its headers with the backup key', async () => {
    const body = JSON.stringify({ input: prompt });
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
      return requests.length === 1 ? failedResponse(401) : successResponse();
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

  it('does not use a direct backup connection if the deployment configured a proxy', () => {
    vi.stubEnv('OPENAI_BASE_URL', 'https://proxy.example.test/v1');
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY_BACKUP', backupKey);

    expect(createOgabasseyOpenAIProvider()).toBeNull();
  });

  it('keeps a chat-only backup out of provider lists that opt out', () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY_BACKUP', backupKey);
    vi.stubEnv('META_MODEL_API_KEY', '');

    expect(getOgabasseyPreferredProviders()).toHaveLength(1);
    expect(
      getOgabasseyPreferredProviders({ allowOpenAIBackup: false })
    ).toEqual([]);
  });

  it.each([
    { status: 400, configuredBackup: backupKey, overrideKey: undefined },
    { status: 403, configuredBackup: backupKey, overrideKey: undefined },
    { status: 404, configuredBackup: backupKey, overrideKey: undefined },
    { status: 401, configuredBackup: primaryKey, overrideKey: undefined },
    { status: 401, configuredBackup: backupKey, overrideKey: 'test-override' },
  ])('preserves the first failure when the request is invalid or no distinct backup applies ($status)', async ({
    status,
    configuredBackup,
    overrideKey,
  }) => {
    vi.stubEnv('OPENAI_API_KEY', primaryKey);
    vi.stubEnv('OPENAI_API_KEY_BACKUP', configuredBackup);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => failedResponse(status));
    vi.stubGlobal('fetch', fetchMock);

    await expect(sendPrompt(overrideKey)).rejects.toMatchObject({
      statusCode: status,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
