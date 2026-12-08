import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  generateContent: vi.fn(),
  getGenerativeModel: vi.fn(),
}));

vi.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: vi.fn(function GoogleGenerativeAIMock() {
    return {
      getGenerativeModel: (params: { model: string }) => {
        mocks.getGenerativeModel(params);
        return {
          generateContent: (
            parts: unknown,
            requestOptions?: { signal?: AbortSignal }
          ) => mocks.generateContent(parts, requestOptions),
        };
      },
    };
  }),
}));

import {
  ACTIVE_TEXT_MODEL_NAME,
  FALLBACK_TEXT_MODEL_NAME,
} from '@/ai/provider';
import {
  DEVICE_GRADING_ATTEMPT_TIMEOUT_MS,
  DEVICE_GRADING_MODELS,
  DEVICE_GRADING_TOTAL_BUDGET_MS,
  gradeDeviceWithGemini,
} from './grade-device-ai';

const SAMPLE_PARTS = [{ data: 'AQID', mimeType: 'video/mp4' }];

function okResult(payload: unknown) {
  return {
    response: { text: () => JSON.stringify(payload) },
  };
}

describe('gradeDeviceWithGemini', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('GEMINI_API_KEY', 'test-gemini-key');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('uses the Gemini-only fallback chain starting with gemini-3-flash-preview', () => {
    expect(DEVICE_GRADING_MODELS).toEqual([
      'gemini-3-flash-preview',
      ACTIVE_TEXT_MODEL_NAME,
      FALLBACK_TEXT_MODEL_NAME,
    ]);
  });

  it('fails immediately when no Gemini API key is configured', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('GOOGLE_GENAI_API_KEY', '');

    await expect(gradeDeviceWithGemini(SAMPLE_PARTS)).rejects.toThrow(
      'Device grading is not configured'
    );
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it('aborts immediately when the caller signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      gradeDeviceWithGemini(SAMPLE_PARTS, { signal: controller.signal })
    ).rejects.toThrow('aborted');
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it('retries a transient 503 on the primary model and returns the parsed text', async () => {
    vi.useFakeTimers();
    mocks.generateContent
      .mockRejectedValueOnce(
        Object.assign(
          new Error('[503 Service Unavailable] The model is overloaded'),
          { status: 503 }
        )
      )
      .mockResolvedValueOnce(okResult({ model: 'iPhone 14', grade: 'Good' }));

    const pending = gradeDeviceWithGemini(SAMPLE_PARTS);
    await vi.runAllTimersAsync();
    const result = await pending;

    expect(JSON.parse(result)).toEqual({ model: 'iPhone 14', grade: 'Good' });
    expect(mocks.getGenerativeModel).toHaveBeenCalledTimes(1);
    expect(mocks.getGenerativeModel).toHaveBeenCalledWith({
      model: 'gemini-3-flash-preview',
    });
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
  });

  it('falls back through gemini-2.5-flash to gemini-2.5-flash-lite on persistent 503', async () => {
    vi.useFakeTimers();
    const unavailable = Object.assign(new Error('503 Service Unavailable'), {
      status: 503,
    });
    mocks.generateContent
      .mockRejectedValueOnce(unavailable)
      .mockRejectedValueOnce(unavailable)
      .mockRejectedValueOnce(unavailable)
      .mockRejectedValueOnce(unavailable)
      .mockResolvedValueOnce(
        okResult({ model: 'Pixel 8', grade: 'Excellent' })
      );

    const pending = gradeDeviceWithGemini(SAMPLE_PARTS);
    await vi.runAllTimersAsync();
    const result = await pending;

    expect(JSON.parse(result)).toEqual({
      model: 'Pixel 8',
      grade: 'Excellent',
    });
    expect(
      mocks.getGenerativeModel.mock.calls.map(([arg]) => arg.model)
    ).toEqual([
      'gemini-3-flash-preview',
      ACTIVE_TEXT_MODEL_NAME,
      FALLBACK_TEXT_MODEL_NAME,
    ]);
    expect(mocks.generateContent).toHaveBeenCalledTimes(5);
  });

  it('skips same-model retries on 429 quota and falls back across Gemini models', async () => {
    mocks.generateContent
      .mockRejectedValueOnce(
        Object.assign(new Error('[429 Too Many Requests] quota exceeded'), {
          status: 429,
        })
      )
      .mockResolvedValueOnce(okResult({ model: 'iPhone 15', grade: 'Good' }));

    const result = await gradeDeviceWithGemini(SAMPLE_PARTS);

    expect(JSON.parse(result)).toEqual({ model: 'iPhone 15', grade: 'Good' });
    expect(
      mocks.getGenerativeModel.mock.calls.map(([arg]) => arg.model)
    ).toEqual(['gemini-3-flash-preview', ACTIVE_TEXT_MODEL_NAME]);
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      '400 Bad Request',
      Object.assign(new Error('400 Bad Request'), { status: 400 }),
    ],
    [
      '401 Unauthorized',
      Object.assign(new Error('401 Unauthorized'), { status: 401 }),
    ],
    [
      '403 Forbidden',
      Object.assign(new Error('403 Forbidden'), { status: 403 }),
    ],
    ['API_KEY_INVALID', new Error('API_KEY_INVALID: key expired')],
  ])('fails fast without retries or fallback on terminal error (%s)', async (_label, error) => {
    mocks.generateContent.mockRejectedValue(error);

    await expect(gradeDeviceWithGemini(SAMPLE_PARTS)).rejects.toThrow(
      error.message
    );
    expect(mocks.generateContent).toHaveBeenCalledTimes(1);
    expect(mocks.getGenerativeModel).toHaveBeenCalledTimes(1);
  });

  it('falls back across models when a model returns an invalid-model 400, generateContent incompatibility, or transient invalid message', async () => {
    mocks.generateContent
      .mockRejectedValueOnce(
        Object.assign(
          new Error(
            '400 gemini-3-flash-preview is not supported in the generateContent API'
          ),
          {
            status: 400,
          }
        )
      )
      .mockRejectedValueOnce(
        Object.assign(
          new Error('503 Service Unavailable: invalid upstream response'),
          {
            status: 503,
          }
        )
      )
      .mockResolvedValueOnce(okResult({ model: 'iPhone 13', grade: 'Good' }));

    const pending = gradeDeviceWithGemini(SAMPLE_PARTS, {
      retryConfig: {
        maxRetries: 0,
        initialDelayMs: 0,
        maxDelayMs: 0,
        backoffMultiplier: 1,
      },
    });
    const result = await pending;

    expect(JSON.parse(result)).toEqual({ model: 'iPhone 13', grade: 'Good' });
    expect(
      mocks.getGenerativeModel.mock.calls.map(([arg]) => arg.model)
    ).toEqual([
      'gemini-3-flash-preview',
      ACTIVE_TEXT_MODEL_NAME,
      FALLBACK_TEXT_MODEL_NAME,
    ]);
  });

  it('keeps 403 auth errors terminal even if the message mentions generateContent', async () => {
    const authError = Object.assign(
      new Error(
        '403 Forbidden: model is not supported in the generateContent API'
      ),
      { status: 403 }
    );
    mocks.generateContent.mockRejectedValue(authError);

    await expect(gradeDeviceWithGemini(SAMPLE_PARTS)).rejects.toThrow(
      authError.message
    );
    expect(mocks.generateContent).toHaveBeenCalledTimes(1);
    expect(mocks.getGenerativeModel).toHaveBeenCalledTimes(1);
  });

  it('aborts a hanging attempt after the per-attempt timeout and falls back', async () => {
    vi.useFakeTimers();
    mocks.generateContent
      .mockImplementationOnce(
        (_parts: unknown, requestOptions?: { signal?: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            requestOptions?.signal?.addEventListener('abort', () => {
              reject(new DOMException('Aborted', 'AbortError'));
            });
          })
      )
      .mockResolvedValueOnce(okResult({ model: 'Galaxy S23', grade: 'Fair' }));

    const pending = gradeDeviceWithGemini(SAMPLE_PARTS);
    await vi.advanceTimersByTimeAsync(DEVICE_GRADING_ATTEMPT_TIMEOUT_MS);
    const result = await pending;

    expect(JSON.parse(result)).toEqual({ model: 'Galaxy S23', grade: 'Fair' });
    expect(
      mocks.getGenerativeModel.mock.calls.map(([arg]) => arg.model)
    ).toEqual(['gemini-3-flash-preview', ACTIVE_TEXT_MODEL_NAME]);
  });

  it('stops falling back when the total budget deadline is exhausted', async () => {
    vi.useFakeTimers();
    // Simulate a call that hangs completely (not even listening to signal).
    mocks.generateContent.mockImplementation(() => new Promise(() => {}));

    const pending = gradeDeviceWithGemini(SAMPLE_PARTS);
    const rejection = expect(pending).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(DEVICE_GRADING_TOTAL_BUDGET_MS);
    await rejection;

    // 20s (model 1) + 20s (model 2) + 8s (model 3 capped to remaining) = 48s.
    expect(mocks.generateContent).toHaveBeenCalledTimes(3);
  });
});
