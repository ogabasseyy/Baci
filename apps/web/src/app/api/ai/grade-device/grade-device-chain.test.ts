import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  gradeDeviceWithOpenAI: vi.fn(),
  gradeDeviceWithGemini: vi.fn(),
}));

vi.mock('./grade-device-openai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./grade-device-openai')>();
  return {
    ...actual,
    gradeDeviceWithOpenAI: mocks.gradeDeviceWithOpenAI,
  };
});

vi.mock('./grade-device-ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./grade-device-ai')>();
  return {
    ...actual,
    gradeDeviceWithGemini: mocks.gradeDeviceWithGemini,
  };
});

import { gradeDeviceMedia } from './grade-device-chain';

const SAMPLE_FRAMES = [{ data: 'AQID', mimeType: 'image/jpeg' }];
const VALID_RESULT = {
  model: 'iPhone 14 Pro',
  grade: 'Good' as const,
  observations: ['Minor bezel scratches'],
};

describe('gradeDeviceMedia', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('GEMINI_API_KEY', 'test-gemini-key');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('returns OpenAI gpt-6-luna result without calling Gemini when valid', async () => {
    mocks.gradeDeviceWithOpenAI.mockResolvedValueOnce(
      JSON.stringify(VALID_RESULT)
    );

    const outcome = await gradeDeviceMedia(SAMPLE_FRAMES);

    expect(outcome).toEqual({ ok: true, data: VALID_RESULT });
    expect(mocks.gradeDeviceWithGemini).not.toHaveBeenCalled();
  });

  it('falls back to Gemini when OpenAI throws and Gemini is configured', async () => {
    mocks.gradeDeviceWithOpenAI.mockRejectedValueOnce(
      new Error('503 overload')
    );
    mocks.gradeDeviceWithGemini.mockResolvedValueOnce(
      JSON.stringify(VALID_RESULT)
    );

    const outcome = await gradeDeviceMedia(SAMPLE_FRAMES);

    expect(outcome).toEqual({ ok: true, data: VALID_RESULT });
    expect(mocks.gradeDeviceWithGemini).toHaveBeenCalledTimes(1);
  });

  it('falls back to Gemini when OpenAI output is unreadable', async () => {
    mocks.gradeDeviceWithOpenAI.mockResolvedValueOnce('not valid json {');
    mocks.gradeDeviceWithGemini.mockResolvedValueOnce(
      JSON.stringify(VALID_RESULT)
    );

    const outcome = await gradeDeviceMedia(SAMPLE_FRAMES);

    expect(outcome).toEqual({ ok: true, data: VALID_RESULT });
    expect(mocks.gradeDeviceWithGemini).toHaveBeenCalledTimes(1);
  });

  it('returns failed without calling Gemini when OpenAI fails and no Gemini key exists', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('GOOGLE_GENAI_API_KEY', '');
    mocks.gradeDeviceWithOpenAI.mockRejectedValueOnce(new Error('OpenAI down'));

    const outcome = await gradeDeviceMedia(SAMPLE_FRAMES);

    expect(outcome).toMatchObject({ ok: false, kind: 'failed' });
    expect(mocks.gradeDeviceWithGemini).not.toHaveBeenCalled();
  });

  it('returns unreadable without calling Gemini when OpenAI returns invalid schema and no Gemini key exists', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('GOOGLE_GENAI_API_KEY', '');
    mocks.gradeDeviceWithOpenAI.mockResolvedValueOnce(
      JSON.stringify({ model: 'iPhone 14', grade: 'Mint', observations: [] })
    );

    const outcome = await gradeDeviceMedia(SAMPLE_FRAMES);

    expect(outcome).toEqual({ ok: false, kind: 'unreadable' });
    expect(mocks.gradeDeviceWithGemini).not.toHaveBeenCalled();
  });
});
