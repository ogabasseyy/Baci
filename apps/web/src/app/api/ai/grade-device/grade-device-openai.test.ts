import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gradeDeviceWithOpenAI } from './grade-device-openai';

const SAMPLE_IMAGE = [{ data: 'AQID', mimeType: 'image/jpeg' }];

function openAiResponsesOk(text: string) {
  return Response.json({
    id: 'resp_grade',
    created_at: 0,
    model: 'gpt-6-luna',
    status: 'completed',
    output: [
      {
        id: 'msg_grade',
        type: 'message',
        role: 'assistant',
        status: 'completed',
        content: [{ type: 'output_text', text, annotations: [] }],
      },
    ],
    usage: { input_tokens: 20, output_tokens: 15, total_tokens: 35 },
  });
}

function openAiError(status: number) {
  return Response.json(
    { error: { message: 'OpenAI failure', type: 'test_error' } },
    { status }
  );
}

describe('gradeDeviceWithOpenAI', () => {
  beforeEach(() => {
    vi.stubEnv('OPENAI_BASE_URL', undefined);
    vi.stubEnv('OPENAI_API_KEY', 'openai-primary-key');
    vi.stubEnv('OPENAI_API_KEY_BACKUP', 'openai-backup-key');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns null when no OpenAI keys are configured', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY_BACKUP', '');
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    await expect(gradeDeviceWithOpenAI(SAMPLE_IMAGE)).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns null for raw video parts so Gemini handles video clips', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      gradeDeviceWithOpenAI([{ data: 'AQID', mimeType: 'video/mp4' }])
    ).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses gpt-6-luna on /v1/responses with primary key and image parts', async () => {
    const payload = {
      model: 'iPhone 13 Pro',
      grade: 'Good',
      observations: ['Light bezel wear', 'Clean OLED display'],
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        openAiResponsesOk(`\`\`\`json\n${JSON.stringify(payload)}\n\`\`\``)
      );
    vi.stubGlobal('fetch', fetchMock);

    const text = await gradeDeviceWithOpenAI(SAMPLE_IMAGE);

    expect(JSON.parse(text ?? '')).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://api.openai.com/v1/responses');
    expect(new Headers(init?.headers).get('authorization')).toBe(
      'Bearer openai-primary-key'
    );
    const requestBody = JSON.parse(String(init?.body)) as Record<
      string,
      unknown
    >;
    expect(requestBody.model).toBe('gpt-6-luna');
    expect(requestBody.reasoning).toEqual({ effort: 'none' });
    expect(requestBody.store).toBe(false);
  });

  it('fails over from primary OPENAI_API_KEY to OPENAI_API_KEY_BACKUP on 429/5xx', async () => {
    const payload = {
      model: 'Samsung S23 Ultra',
      grade: 'Excellent',
      observations: ['No cracks detected'],
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(openAiError(429))
      .mockResolvedValueOnce(openAiResponsesOk(JSON.stringify(payload)));
    vi.stubGlobal('fetch', fetchMock);

    const text = await gradeDeviceWithOpenAI(SAMPLE_IMAGE);

    expect(JSON.parse(text ?? '')).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      fetchMock.mock.calls.map(([, init]) =>
        new Headers(init?.headers).get('authorization')
      )
    ).toEqual(['Bearer openai-primary-key', 'Bearer openai-backup-key']);
  });

  it('uses OPENAI_API_KEY_BACKUP directly when primary OPENAI_API_KEY is unset', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    const payload = {
      model: 'iPhone 15',
      grade: 'Fair',
      observations: ['Visible frame scuffs'],
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(openAiResponsesOk(JSON.stringify(payload)));
    vi.stubGlobal('fetch', fetchMock);

    const text = await gradeDeviceWithOpenAI(SAMPLE_IMAGE);

    expect(JSON.parse(text ?? '')).toEqual(payload);
    const [, init] = fetchMock.mock.calls[0] ?? [];
    expect(new Headers(init?.headers).get('authorization')).toBe(
      'Bearer openai-backup-key'
    );
  });

  it('aborts immediately when the caller signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      gradeDeviceWithOpenAI(SAMPLE_IMAGE, { signal: controller.signal })
    ).rejects.toThrow('aborted');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
