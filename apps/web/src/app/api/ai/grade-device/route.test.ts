import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  generateContent: vi.fn(),
  getGenerativeModel: vi.fn(),
  verifyCsrf: vi.fn(),
  resolveMerchant: vi.fn(),
  productQuery: {
    eq: vi.fn(),
    ilike: vi.fn(),
    order: vi.fn(),
    result: { data: [] as unknown, error: null as unknown },
  },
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

vi.mock('@/lib/csrf', () => ({ verifyCsrfToken: mocks.verifyCsrf }));

vi.mock('@/lib/storefront-merchant', () => ({
  resolveStorefrontMerchantFromRequest: mocks.resolveMerchant,
}));

vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => ({
    from: (table: string) => {
      if (table !== 'products') throw new Error(`Unexpected table: ${table}`);
      const chain = {
        select: () => chain,
        eq: (...args: unknown[]) => {
          mocks.productQuery.eq(...args);
          return chain;
        },
        ilike: (...args: unknown[]) => {
          mocks.productQuery.ilike(...args);
          return chain;
        },
        gt: () => chain,
        order: (...args: unknown[]) => {
          mocks.productQuery.order(...args);
          return chain;
        },
        range: () => chain,
        returns: () => Promise.resolve(mocks.productQuery.result),
      };
      return chain;
    },
  }),
}));

import { ACTIVE_TEXT_MODEL_NAME } from '@/ai/provider';
import { DEVICE_GRADING_MAX_UPLOAD_BYTES } from '@/schemas/device-grading';
import { DEVICE_GRADING_TOTAL_BUDGET_MS } from './grade-device-ai';
import { POST } from './route';
import {
  framesUpload,
  post,
  postWithCookies,
  videoUpload,
} from './route.test-support';

function aiAnswers(answer: unknown) {
  mocks.generateContent.mockResolvedValue({
    response: { text: () => JSON.stringify(answer) },
  });
}

describe('POST /api/ai/grade-device', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.generateContent.mockReset();
    mocks.getGenerativeModel.mockReset();
    mocks.verifyCsrf.mockResolvedValue(true);
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY_BACKUP', '');
    vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', 'usebaci.com');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    aiAnswers({
      model: 'iPhone 13 Pro',
      grade: 'Good',
      observations: ['Minor frame scratches', 'Screen looks intact'],
    });
    mocks.resolveMerchant.mockResolvedValue({
      success: true,
      identifier: 'ogabassey',
      merchant: { id: 'merchant-1', is_published: true },
    });
    mocks.productQuery.result = {
      data: [{ name: 'Apple iPhone 13 Pro 256GB', price: 750000 }],
      error: null,
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('grades a mobile-app upload that carries no CSRF token or cookie', async () => {
    const response = await POST(post(videoUpload()));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.verifyCsrf).not.toHaveBeenCalled();
    expect(body).toEqual({
      success: true,
      data: {
        model: 'iPhone 13 Pro',
        grade: 'Good',
        observations: ['Minor frame scratches', 'Screen looks intact'],
        basePrice: 750000,
        estimatedValue: 450000,
        deductionPercent: 40,
        matchedProduct: 'Apple iPhone 13 Pro 256GB',
      },
    });
  });

  it('rejects a browser request that carries cookies but no valid CSRF token', async () => {
    mocks.verifyCsrf.mockResolvedValue(false);
    const request = postWithCookies(videoUpload());

    const response = await POST(request);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'CSRF validation failed' });
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it('does not let an Authorization header waive CSRF for a cookie-carrying request', async () => {
    mocks.verifyCsrf.mockResolvedValue(false);
    const request = postWithCookies(videoUpload());
    request.headers.set('authorization', 'Bearer anything');

    const response = await POST(request);

    expect(response.status).toBe(403);
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it('grades a browser request whose CSRF token is valid', async () => {
    const request = postWithCookies(videoUpload());

    const response = await POST(request);

    expect(response.status).toBe(200);
    expect(mocks.verifyCsrf).toHaveBeenCalledWith(request);
  });

  it('prices only against the resolved store’s active products', async () => {
    await POST(post(videoUpload()));

    expect(mocks.productQuery.eq).toHaveBeenCalledWith(
      'merchant_id',
      'merchant-1'
    );
    expect(mocks.productQuery.eq).toHaveBeenCalledWith('status', 'active');
  });

  it.each([
    ['Excellent', 525000],
    ['Good', 450000],
    ['Fair', 375000],
    ['Poor', 225000],
  ])('offers a %s device a share of the cheapest matching listing', async (grade, offer) => {
    aiAnswers({ model: 'iPhone 13 Pro', grade, observations: [] });

    const response = await POST(post(videoUpload()));

    expect((await response.json()).data.estimatedValue).toBe(offer);
    expect(mocks.productQuery.order).toHaveBeenCalledWith('price', {
      ascending: true,
    });
  });

  it('accepts still frames and sends each one to the model', async () => {
    const response = await POST(post(framesUpload(4)));

    expect(response.status).toBe(200);
    const parts = mocks.generateContent.mock.calls[0]?.[0] as unknown[];
    expect(parts).toHaveLength(5);
    expect(parts[1]).toEqual({
      inlineData: { data: 'AQID', mimeType: 'image/jpeg' },
    });
  });

  it('returns 400 when no media is provided', async () => {
    const response = await POST(post(new FormData()));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'No video file provided' });
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it('returns 400 for a malformed upload body', async () => {
    const request = new NextRequest(
      'https://ogabassey.com/api/ai/grade-device',
      {
        method: 'POST',
        body: 'not-a-form',
        headers: { 'content-type': 'multipart/form-data; boundary=x' },
      }
    );

    const response = await POST(request);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: 'Invalid upload',
      code: 'INVALID_UPLOAD',
    });
  });

  it('rejects an upload above the size budget before calling the model', async () => {
    const response = await POST(
      post(videoUpload(DEVICE_GRADING_MAX_UPLOAD_BYTES + 1))
    );

    expect(response.status).toBe(413);
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it('rejects frames that are not images and too many frames', async () => {
    const wrongType = await POST(post(framesUpload(1, 'text/html')));
    const tooMany = await POST(post(framesUpload(7)));

    expect(wrongType.status).toBe(400);
    expect(tooMany.status).toBe(400);
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it('does not call the model when the storefront cannot be resolved', async () => {
    mocks.resolveMerchant.mockResolvedValue({
      success: false,
      status: 404,
      error: 'Device check is only available on storefront hosts',
    });

    const response = await POST(post(videoUpload()));

    expect(response.status).toBe(404);
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it('returns a safe error when the model call fails', async () => {
    mocks.generateContent.mockRejectedValue(
      new Error('429 quota exceeded for key AIza-secret')
    );

    const response = await POST(post(videoUpload()));
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body.code).toBe('ANALYSIS_FAILED');
    expect(JSON.stringify(body)).not.toContain('AIza');
  });

  it('reports malformed model output as unreadable, not as a transient failure', async () => {
    mocks.generateContent.mockResolvedValue({
      response: { text: () => 'Sorry, I cannot tell {' },
    });

    const response = await POST(post(videoUpload()));

    expect(response.status).toBe(502);
    expect((await response.json()).code).toBe('ANALYSIS_UNREADABLE');
  });

  it('rejects a model answer outside the expected shape', async () => {
    aiAnswers({ model: 'iPhone 13 Pro', grade: 'Mint', observations: [] });

    const response = await POST(post(videoUpload()));

    expect(response.status).toBe(502);
    expect((await response.json()).code).toBe('ANALYSIS_UNREADABLE');
    expect(mocks.productQuery.eq).not.toHaveBeenCalled();
  });

  it('retries a transient Gemini 503 on the primary model and succeeds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    mocks.generateContent
      .mockRejectedValueOnce(
        Object.assign(
          new Error('[503 Service Unavailable] The model is overloaded'),
          { status: 503 }
        )
      )
      .mockResolvedValueOnce({
        response: {
          text: () =>
            JSON.stringify({
              model: 'iPhone 13 Pro',
              grade: 'Good',
              observations: ['Minor frame scratches'],
            }),
        },
      });

    const pending = POST(post(videoUpload()));
    await vi.waitFor(() =>
      expect(mocks.generateContent).toHaveBeenCalledTimes(1)
    );
    await vi.advanceTimersByTimeAsync(600);
    const response = await pending;

    expect(response.status).toBe(200);
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
    expect(
      mocks.getGenerativeModel.mock.calls.map(([arg]) => arg.model)
    ).toEqual(['gemini-3-flash-preview']);
  });

  it('falls back to gemini-2.5-flash when the primary model keeps returning 503', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const unavailable = Object.assign(new Error('503 Service Unavailable'), {
      status: 503,
    });
    mocks.generateContent
      .mockRejectedValueOnce(unavailable)
      .mockRejectedValueOnce(unavailable)
      .mockResolvedValueOnce({
        response: {
          text: () =>
            JSON.stringify({
              model: 'iPhone 13 Pro',
              grade: 'Good',
              observations: ['Clean display'],
            }),
        },
      });

    const pending = POST(post(videoUpload()));
    await vi.waitFor(() =>
      expect(mocks.generateContent).toHaveBeenCalledTimes(1)
    );
    await vi.advanceTimersByTimeAsync(600);
    const response = await pending;

    expect(response.status).toBe(200);
    expect(mocks.generateContent).toHaveBeenCalledTimes(3);
    expect(
      mocks.getGenerativeModel.mock.calls.map(([arg]) => arg.model)
    ).toEqual(['gemini-3-flash-preview', ACTIVE_TEXT_MODEL_NAME]);
  });

  it.each([
    [
      '401 Unauthorized',
      Object.assign(new Error('401 Unauthorized'), { status: 401 }),
    ],
    [
      '400 Bad Request',
      Object.assign(new Error('400 Bad Request'), { status: 400 }),
    ],
  ])('fails fast without retrying or falling back on non-retryable %s', async (_label, error) => {
    mocks.generateContent.mockRejectedValue(error);

    const response = await POST(post(videoUpload()));
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body.code).toBe('ANALYSIS_FAILED');
    expect(mocks.generateContent).toHaveBeenCalledTimes(1);
    expect(mocks.getGenerativeModel).toHaveBeenCalledTimes(1);
  });

  it('stops within the total budget deadline when the first attempt exhausts it', async () => {
    let now = 1_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
    mocks.generateContent.mockImplementation(() => {
      now += DEVICE_GRADING_TOTAL_BUDGET_MS + 1;
      return Promise.reject(new Error('503 Service Unavailable'));
    });

    const response = await POST(post(videoUpload()));
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body.code).toBe('ANALYSIS_FAILED');
    // Must stop immediately after the budget is exhausted instead of
    // retrying or starting fallback models.
    expect(mocks.generateContent).toHaveBeenCalledTimes(1);
    nowSpy.mockRestore();
  });

  it('uses OpenAI gpt-6-luna with primary and backup key failover for still frames without calling Gemini', async () => {
    vi.stubEnv('OPENAI_BASE_URL', undefined);
    vi.stubEnv('OPENAI_API_KEY', 'primary-openai-key');
    vi.stubEnv('OPENAI_API_KEY_BACKUP', 'backup-openai-key');
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json(
          { error: { message: 'rate limit', type: 'rate_limit' } },
          { status: 429 }
        )
      )
      .mockResolvedValueOnce(
        Response.json({
          id: 'resp_route',
          created_at: 0,
          model: 'gpt-6-luna',
          status: 'completed',
          output: [
            {
              id: 'msg_route',
              type: 'message',
              role: 'assistant',
              status: 'completed',
              content: [
                {
                  type: 'output_text',
                  text: JSON.stringify({
                    model: 'iPhone 13 Pro',
                    grade: 'Excellent',
                    observations: [
                      'Zero screen cracks',
                      'Clean titanium frame',
                    ],
                  }),
                  annotations: [],
                },
              ],
            },
          ],
          usage: { input_tokens: 18, output_tokens: 12, total_tokens: 30 },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const response = await POST(post(framesUpload(2)));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      data: {
        model: 'iPhone 13 Pro',
        grade: 'Excellent',
        estimatedValue: 525000,
      },
    });
    expect(mocks.generateContent).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      fetchMock.mock.calls.map(([, init]) =>
        new Headers(init?.headers).get('authorization')
      )
    ).toEqual(['Bearer primary-openai-key', 'Bearer backup-openai-key']);
    const firstBody = JSON.parse(
      String(fetchMock.mock.calls[0]?.[1]?.body)
    ) as {
      model: string;
    };
    expect(firstBody.model).toBe('gpt-6-luna');
  });

  it('falls back to Gemini when OpenAI gpt-6-luna fails on still frames', async () => {
    vi.stubEnv('OPENAI_BASE_URL', undefined);
    vi.stubEnv('OPENAI_API_KEY', 'primary-openai-key');
    vi.stubEnv('OPENAI_API_KEY_BACKUP', 'backup-openai-key');
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json(
          { error: { message: 'unavailable', type: 'server_error' } },
          { status: 503 }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    const response = await POST(post(framesUpload(2)));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toMatchObject({
      model: 'iPhone 13 Pro',
      grade: 'Good',
    });
    expect(mocks.generateContent).toHaveBeenCalledTimes(1);
  });
});
