import { expect, it, vi } from 'vitest';
import { humanRequest } from './human';

const resolve = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agentic/agentic-chat-tenant', () => ({
  resolveAgenticChatTenant: resolve,
}));
vi.mock('@/lib/ekaette-shopping/catalog-tenant', () => ({
  resolveCatalogTenant: () => null,
}));
const command = { op: 'poll', token: 'a'.repeat(72), after: 0 };
it('rejects disagreement between the rate limit operation and the actual command', async () => {
  const req = new Request('https://shop.test', {
    headers: { 'x-baci-human-chat': 'send' },
  });
  expect((await humanRequest(req, command)).status).toBe(400);
  expect(resolve).not.toHaveBeenCalled();
});
it('rejects a different storefront before inbox access', async () => {
  resolve.mockResolvedValue({ merchantSlug: 'other' });
  const req = new Request('https://shop.test', {
    headers: { 'x-baci-storefront-slug': 'shop', 'x-baci-human-chat': 'poll' },
  });
  expect((await humanRequest(req, command)).status).toBe(403);
});
