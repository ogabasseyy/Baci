import { NextRequest } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from './route';

afterEach(() => vi.unstubAllEnvs());

it('keeps bootstrap disabled and private when edge admission is off', async () => {
  vi.stubEnv('QUIZ_EDGE_ADMISSION_ENABLED', 'false');
  const request = new NextRequest('https://example.test/player-pass', {
    method: 'POST',
  });
  const result = await POST(request, {
    params: Promise.resolve({ eventId: 'unconfigured' }),
  });
  expect(result.status).toBe(200);
  expect(result.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await result.json()).toEqual({ enabled: false });
});
