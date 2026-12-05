import './route.test-support';
import { generateText } from 'ai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCachedSantaProducts } from '@/ai/santa-data';
import { resolveAgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { POST } from './route';
import {
  makeRequest,
  respondByModel,
  wishOpeningTime,
} from './route.test-support';
import { logSantaInteraction } from './santa-analytics';

const wish = { messages: [{ role: 'user', content: 'I want a phone!' }] };

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  respondByModel({ 'mock-active-model': 'Ho ho ho!' });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Santa wish season', () => {
  it('rejects standard wishes a millisecond before December 25 in Lagos', async () => {
    vi.setSystemTime(wishOpeningTime.getTime() - 1);

    const response = await POST(makeRequest(wish));

    expect(response.status).toBe(409);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({
      code: 'SANTA_WISHES_NOT_OPEN',
      message: expect.stringContaining('December 25'),
    });
    expect(resolveAgenticChatTenant).not.toHaveBeenCalled();
    expect(getCachedSantaProducts).not.toHaveBeenCalled();
    expect(generateText).not.toHaveBeenCalled();
    expect(logSantaInteraction).not.toHaveBeenCalled();
  });

  it('returns the same pre-opening notice for an unknown storefront', async () => {
    vi.setSystemTime(wishOpeningTime.getTime() - 1);
    const expected = await POST(makeRequest(wish));
    const request = makeRequest(wish);
    request.headers.set('x-baci-storefront-slug', 'unknown-store');
    let response: Response | undefined;

    await vi.mocked(resolveAgenticChatTenant).withImplementation(
      async () => null,
      async () => {
        response = await POST(request);
      }
    );

    expect(expected.status).toBe(409);
    expect(response?.status).toBe(409);
    expect(await response?.json()).toEqual(await expected.json());
    expect(resolveAgenticChatTenant).not.toHaveBeenCalled();
  });

  it('rejects an invalid payload before returning the pre-opening notice', async () => {
    vi.setSystemTime(wishOpeningTime.getTime() - 1);

    const response = await POST(makeRequest({ messages: [] }));

    expect(response.status).toBe(400);
    expect(resolveAgenticChatTenant).not.toHaveBeenCalled();
  });

  it('accepts a wish at the December 25 Lagos boundary', async () => {
    vi.setSystemTime(wishOpeningTime);

    const response = await POST(makeRequest(wish));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('Ho ho ho!');
  });

  it('ends standard wishes at the January 1 Lagos boundary', async () => {
    vi.setSystemTime(new Date('2026-12-31T23:00:00.000Z'));

    const response = await POST(makeRequest(wish));

    expect(response.status).toBe(409);
    expect(generateText).not.toHaveBeenCalled();
  });
});
