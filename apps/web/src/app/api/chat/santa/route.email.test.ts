import './route.test-support';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';
import {
  makeRequest,
  respondByModel,
  santaRouteState,
  wishOpeningTime,
} from './route.test-support';

vi.mock('../ogabassey-phone-response', () => ({
  tryOgabasseyPhoneResponse: async () =>
    new Response('In stock.', {
      headers: { 'x-baci-shopping-state': 'test-state' },
    }),
}));
describe('Santa chat contact email', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(wishOpeningTime);
    santaRouteState.rateLimitAllowed = true;
    santaRouteState.mockProducts = 'Product List Here';
    respondByModel({ 'mock-active-model': 'Ho ho ho!' });
  });
  afterEach(() => vi.useRealTimers());

  it('records shopping replies once without consuming the customer response', async () => {
    const { resolveAgenticChatTenant } = await import(
      '@/lib/agentic/agentic-chat-tenant'
    );
    const { logSantaInteraction } = await import('./santa-analytics');
    const req = makeRequest({
      messages: [{ role: 'user', content: 'Still available?' }],
      customerEmail: 'guest@example.invalid',
    });
    const tenant = await resolveAgenticChatTenant(req);
    if (!tenant) throw new Error('Missing test store');
    vi.mocked(resolveAgenticChatTenant).mockResolvedValueOnce({
      ...tenant,
      merchantSlug: 'ogabassey',
    });
    const response = await POST(req);
    expect(await response.text()).toBe('In stock.');
    expect(response.headers.get('x-baci-shopping-state')).toBe('test-state');
    await vi.waitFor(() =>
      expect(logSantaInteraction).toHaveBeenCalledTimes(1)
    );
    expect(logSantaInteraction).toHaveBeenCalledWith(
      expect.objectContaining({
        customerEmail: 'guest@example.invalid',
        userMessage: 'Still available?',
        response: 'In stock.',
      })
    );
  });

  it('forwards normalized customerEmail to logSantaInteraction', async () => {
    const { logSantaInteraction } = await import('./santa-analytics');
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Hi Santa!' }],
        customerEmail: ' Festive@Example.com ',
      })
    );

    expect(response.status).toBe(200);
    expect(logSantaInteraction).toHaveBeenCalledWith(
      expect.objectContaining({
        customerEmail: 'festive@example.com',
      })
    );
  });
});
