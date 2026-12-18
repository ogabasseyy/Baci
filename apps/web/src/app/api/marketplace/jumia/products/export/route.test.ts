import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { type AuthResult, authenticateApiRequest } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import { POST } from './route';

vi.mock('@/lib/api-auth', () => ({ authenticateApiRequest: vi.fn() }));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: vi.fn() }));

const from = vi.fn();
const rpc = vi.fn();
const request = (body: string) =>
  new NextRequest(
    'https://synthetic.test/api/marketplace/jumia/products/export',
    {
      method: 'POST',
      body,
    }
  );

beforeEach(() => {
  vi.resetAllMocks();
  const syntheticAuth: AuthResult = {
    user: { id: 'synthetic-user' } as AuthResult['user'],
    supabase: { from, rpc } as unknown as AuthResult['supabase'],
    error: null,
  };
  vi.mocked(authenticateApiRequest).mockResolvedValue(syntheticAuth);
  vi.mocked(checkCsrfProtection).mockResolvedValue({ valid: true });
});

it.each([
  '{"integrationId":"synthetic","productId":"synthetic"}',
  '{',
])('returns a no-store retirement response without touching the body or writing for %s', async (body) => {
  const input = request(body);

  const response = await POST(input);

  expect(input.bodyUsed).toBe(false);
  expect(response.status).toBe(410);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  await expect(response.json()).resolves.toMatchObject({
    code: 'JUMIA_UNBATCHED_EXPORT_RETIRED',
  });
  expect(from).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});

it('authenticates before checking CSRF and never reads an unauthenticated body', async () => {
  vi.mocked(authenticateApiRequest).mockResolvedValue({
    user: null,
    supabase: null,
    error: 'Unauthorized',
  });
  const input = request('{');

  expect((await POST(input)).status).toBe(401);
  expect(input.bodyUsed).toBe(false);
  expect(checkCsrfProtection).not.toHaveBeenCalled();
});

it('returns a no-store refusal when authenticated CSRF fails', async () => {
  vi.mocked(checkCsrfProtection).mockResolvedValue({ valid: false });

  const response = await POST(request('{'));

  expect(response.status).toBe(403);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(from).not.toHaveBeenCalled();
});

it('does not leak the authentication dependency error', async () => {
  vi.mocked(authenticateApiRequest).mockRejectedValue(
    new Error('synthetic internal detail')
  );

  const response = await POST(request('{'));

  expect(response.status).toBe(500);
  await expect(response.json()).resolves.toEqual({
    error: 'Export unavailable',
  });
});
