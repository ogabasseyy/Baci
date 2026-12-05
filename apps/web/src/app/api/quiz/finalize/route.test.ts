import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  finalize: vi.fn(),
  publish: vi.fn(),
  workerUrl: vi.fn(),
}));
vi.mock(import('next/server'), async (importOriginal) => ({
  ...(await importOriginal()),
  after: mocks.after,
}));
vi.mock('@/env', () => ({ getCronSecret: () => process.env.CRON_SECRET }));
vi.mock('@/lib/quiz/finalize-due-quiz-events', () => ({
  finalizeDueQuizEvents: mocks.finalize,
  publishQuizEdgeUpdates: mocks.publish,
}));

vi.mock('@/lib/quiz/quiz-edge-config', () => ({
  getQuizEdgeWorkerUrl: mocks.workerUrl,
  getQuizInternalCoordinatorSecret: () => 'coordinator-secret',
}));

import { GET, POST } from './route';

function request(authorization?: string) {
  return new NextRequest('http://localhost/api/quiz/finalize', {
    headers: authorization ? { Authorization: authorization } : {},
  });
}

describe('/api/quiz/finalize', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = 'cron-secret';
    mocks.workerUrl.mockReturnValue('https://edge.example');
    mocks.finalize.mockResolvedValue({
      body: { testClosed: 2, awarded: 0 },
      status: 200,
    });
  });

  it('fails closed when the cron secret is missing', async () => {
    delete process.env.CRON_SECRET;
    const response = await GET(request('Bearer cron-secret'));
    expect(response.status).toBe(500);
    expect(mocks.finalize).not.toHaveBeenCalled();
  });

  it('rejects missing or invalid authorization', async () => {
    await expect(
      GET(request()).then((response) => response.status)
    ).resolves.toBe(401);
    await expect(
      GET(request('Bearer wrong')).then((response) => response.status)
    ).resolves.toBe(401);
    expect(mocks.finalize).not.toHaveBeenCalled();
  });

  it('uses the shared direct-worker helper and returns its bounded summary', async () => {
    const response = await GET(request('Bearer cron-secret'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ testClosed: 2, awarded: 0 });
    expect(mocks.finalize).toHaveBeenCalledOnce();
  });
  it('authorizes POST before publishing and keeps it separate from database finalization', async () => {
    await expect(POST(request('Bearer wrong'))).resolves.toMatchObject({
      status: 401,
    });
    expect(mocks.publish).not.toHaveBeenCalled();

    const completion = Promise.resolve({ pending: false });
    mocks.publish.mockImplementationOnce(async (_force, keepAlive) => {
      keepAlive(completion);
      return { pending: true };
    });
    const response = await POST(request('Bearer cron-secret'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ pending: true });
    expect(mocks.publish).toHaveBeenCalledOnce();
    expect(mocks.after).toHaveBeenCalledExactlyOnceWith(completion);
    expect(mocks.finalize).not.toHaveBeenCalled();
  });
  it('reports unavailable Web publication so the VPS can retry', async () => {
    mocks.workerUrl.mockReturnValue(null);
    const response = await POST(request('Bearer cron-secret'));
    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe('5');
    expect(await response.json()).toEqual({
      error: 'Edge publication unavailable',
    });
    expect(mocks.finalize).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
  });
});
