import { expect, it, vi } from 'vitest';
import { POST, routeState } from './route.test-support';
import {
  makeInvalidJsonRequest,
  makeRequest,
} from './route-requests.test-support';

it('returns 429 when rate limited', async () => {
  // Arrange
  routeState.rateLimitAllowed = false;
  routeState.rateLimitResetIn = 45;

  // Act
  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Hi' }],
    })
  );
  const json = await response.json();

  // Assert
  expect(response.status).toBe(429);
  expect(json.error).toBe('Too many requests');
  expect(json.resetIn).toBe(45);
});

it('returns 400 for invalid JSON', async () => {
  // Act
  const response = await POST(makeInvalidJsonRequest());
  const json = await response.json();

  // Assert
  expect(response.status).toBe(400);
  expect(json.error).toBe('Invalid JSON');
});

it('returns 400 for missing messages', async () => {
  // Act
  const response = await POST(makeRequest({}));
  const json = await response.json();

  // Assert
  expect(response.status).toBe(400);
  expect(json.error).toBe('Invalid input');
});

it('returns 400 for empty messages array', async () => {
  // Act
  const response = await POST(makeRequest({ messages: [] }));
  const json = await response.json();

  // Assert
  expect(response.status).toBe(400);
  expect(json.error).toBe('Invalid input');
});

it('returns 400 for an invalid browser session id', async () => {
  // Act
  const response = await POST(
    makeRequest({
      sessionId: 'bad session',
      messages: [{ role: 'user', content: 'Hi' }],
    })
  );
  const json = await response.json();

  // Assert
  expect(response.status).toBe(400);
  expect(json.error).toBe('Invalid input');
});

it('returns 200 with text/plain response on success', async () => {
  // Act
  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );

  // Assert
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toBe(
    'text/plain; charset=utf-8'
  );
  expect(response.headers.get('x-baci-santa-merchant-slug')).toBe('demo-store');
  const text = await response.text();
  expect(text).toBe('AI response');
});

it('returns 503 when no configured tenant resolves', async () => {
  routeState.mockTenant = null;

  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );

  expect(response.status).toBe(503);
});

it('returns 503 when tenant resolution never settles', async () => {
  vi.useFakeTimers();
  try {
    const { resolveAgenticChatTenant } = await import(
      '@/lib/agentic/agentic-chat-tenant'
    );
    vi.mocked(resolveAgenticChatTenant).mockReturnValueOnce(
      new Promise(() => {})
    );
    const pending = POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );
    await vi.advanceTimersByTimeAsync(60_000);
    const response = await pending;

    expect(response.status).toBe(503);
  } finally {
    vi.useRealTimers();
  }
});
