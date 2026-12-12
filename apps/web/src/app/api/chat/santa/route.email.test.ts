import './route.test-support';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';
import {
  makeRequest,
  respondByModel,
  santaRouteState,
  wishOpeningTime,
} from './route.test-support';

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
