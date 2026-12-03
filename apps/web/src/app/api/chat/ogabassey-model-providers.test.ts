import { generateText } from 'ai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '@/lib/logger';
import {
  buildOgabasseyModelProviderOptions,
  buildOgabasseyOpenAIProviderOptions,
  createOgabasseyOpenAIProvider,
  getOgabasseyPreferredProviders,
  OGABASSEY_MODEL_PROVIDER_OPTIONS,
  resolveChainPerProviderTimeoutMs,
} from './ogabassey-model-providers';

describe('ogabassey-model-providers', () => {
  beforeEach(() => {
    vi.stubEnv('OPENAI_API_KEY_BACKUP', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('orders OpenAI, Meta (META_MODEL_API_KEY only), and optional DeepSeek providers', () => {
    vi.stubEnv('OPENAI_API_KEY', 'openai-key');
    vi.stubEnv('META_MODEL_API_KEY', 'meta-key');
    vi.stubEnv('MODEL_API_KEY', 'generic-key-ignored');
    vi.stubEnv('DEEPSEEK_API_KEY', 'deepseek-key');

    expect(
      getOgabasseyPreferredProviders({ includeDeepSeek: false }).map(
        (p) => p.name
      )
    ).toEqual(['openai:gpt-6-luna', 'meta:muse-ember-1.0']);

    expect(
      getOgabasseyPreferredProviders({ includeDeepSeek: true }).map(
        (p) => p.name
      )
    ).toEqual([
      'openai:gpt-6-luna',
      'meta:muse-ember-1.0',
      'deepseek:deepseek-flash',
    ]);
  });

  it('ignores unscoped MODEL_API_KEY when META_MODEL_API_KEY is absent', () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('META_MODEL_API_KEY', '');
    vi.stubEnv('DEEPSEEK_API_KEY', '');
    vi.stubEnv('MODEL_API_KEY', 'unrelated-key');

    expect(getOgabasseyPreferredProviders({ includeDeepSeek: true })).toEqual(
      []
    );
  });

  it('sets OpenAI Responses options with forceReasoning, promptCacheKey, and minimal Meta reasoning effort', () => {
    expect(OGABASSEY_MODEL_PROVIDER_OPTIONS.openai).toEqual({
      reasoningEffort: 'none',
      forceReasoning: true,
      store: false,
      serviceTier: 'default',
    });
    expect(
      buildOgabasseyOpenAIProviderOptions({
        promptCacheKey: 'ekaette:chatwoot:v1:m-1',
        maxToolCalls: 1,
      })
    ).toEqual({
      reasoningEffort: 'none',
      forceReasoning: true,
      store: false,
      serviceTier: 'default',
      promptCacheKey: 'ekaette:chatwoot:v1:m-1',
      maxToolCalls: 1,
    });
    expect(
      buildOgabasseyModelProviderOptions({
        promptCacheKey: 'ogabassey:conversation:v1',
      }).openai
    ).toMatchObject({ promptCacheKey: 'ogabassey:conversation:v1' });
    expect(OGABASSEY_MODEL_PROVIDER_OPTIONS.meta).toEqual({
      reasoningEffort: 'minimal',
    });
    expect(resolveChainPerProviderTimeoutMs(12_000, 2)).toBe(6_000);
    expect(resolveChainPerProviderTimeoutMs(12_000, 3)).toBe(4_000);
    expect(resolveChainPerProviderTimeoutMs(0, 3)).toBe(0);
  });

  it('uses @ai-sdk/openai Responses provider for gpt-6-luna', () => {
    vi.stubEnv('OPENAI_API_KEY', 'openai-key');
    const [openaiProvider] = getOgabasseyPreferredProviders();
    expect(openaiProvider?.name).toBe('openai:gpt-6-luna');
    expect(openaiProvider?.model).toMatchObject({
      provider: 'openai.responses',
      modelId: 'gpt-6-luna',
    });
  });
});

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

  function sendPrompt(overrideKey?: string) {
    const provider = createOgabasseyOpenAIProvider(overrideKey);
    if (!provider) throw new Error('Expected an OpenAI provider');
    return generateText({
      model: provider.responses('gpt-6-luna'),
      prompt,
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
