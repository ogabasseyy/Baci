import { expect, it, vi } from 'vitest';
import {
  generateText,
  POST,
  routeState,
  sanitizeHtml,
} from './route.test-support';
import { CUSTOMER_CHAT_FALLBACK_TEXT } from './route-helpers';
import { makeAbortedRequest, makeRequest } from './route-requests.test-support';

it('sanitizes user messages', async () => {
  // Act
  await POST(
    makeRequest({
      messages: [
        { role: 'user', content: '<img onerror=alert(1)>' },
        { role: 'assistant', content: 'Hello!' },
      ],
    })
  );

  // Assert
  expect(sanitizeHtml).toHaveBeenCalledWith('<img onerror=alert(1)>');
  expect(sanitizeHtml).not.toHaveBeenCalledWith('Hello!');
});

it('limits generic shopping recovery to the three read-only catalog tools', async () => {
  // Act
  await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Find a laptop' }],
    })
  );

  // Assert
  expect(generateText).toHaveBeenCalledWith(
    expect.objectContaining({
      model: 'mock-model',
      system: expect.stringContaining(
        'intelligent shopping assistant for the configured storefront'
      ),
      tools: expect.objectContaining({
        searchProducts: expect.objectContaining({
          description:
            'Search products Include a product or category. If only a budget is known, ask which product the shopper needs.',
        }),
        getProductDetails: expect.objectContaining({
          description: 'Get product details',
        }),
        getRecommendations: expect.objectContaining({
          description: 'Get recommendations',
        }),
      }),
    })
  );
  expect(
    Object.keys(vi.mocked(generateText).mock.calls[0][0].tools ?? {}).sort()
  ).toEqual(['getProductDetails', 'getRecommendations', 'searchProducts']);
});

it('returns a static chat fallback when Gemini generation fails', async () => {
  // Arrange
  routeState.generateTextError = new Error('Model unavailable');
  const errorSpy = vi
    .spyOn(console, 'error')
    .mockImplementation(() => undefined);

  // Act
  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );
  const text = await response.text();

  // Assert
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toBe(
    'text/plain; charset=utf-8'
  );
  expect(response.headers.get('x-baci-chat-fallback')).toBe('static');
  expect(text).toBe(CUSTOMER_CHAT_FALLBACK_TEXT);
  expect(errorSpy).toHaveBeenCalledWith(
    '[Agentic Chat] Cloud provider fallback failed; returning static response:',
    'Model unavailable'
  );
});

it('returns a static chat fallback when Gemini returns empty text', async () => {
  routeState.generateTextResult = { text: '   ' };

  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );
  const text = await response.text();

  expect(response.status).toBe(200);
  expect(response.headers.get('x-baci-chat-fallback')).toBe('static');
  expect(text).toBe(CUSTOMER_CHAT_FALLBACK_TEXT);
});

it('uses tenant chatFallbackCopy override when cloud providers return empty text', async () => {
  routeState.generateTextResult = { text: '   ' };
  routeState.mockTenant = {
    agenticCheckoutEnabled: true,
    businessName: 'Demo Store',
    chatFallbackCopy: 'Custom store fallback copy via WhatsApp.',
    currencyCode: 'NGN',
    merchantId: 'merchant-1',
    merchantSlug: 'demo-store',
    priceNegotiationEnabled: true,
  };

  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );
  const text = await response.text();

  expect(response.status).toBe(200);
  expect(response.headers.get('x-baci-chat-fallback')).toBe('static');
  expect(text).toBe('Custom store fallback copy via WhatsApp.');
});

it('preserves client abort handling when Gemini generation aborts', async () => {
  const abortError = new Error('The operation was aborted');
  abortError.name = 'AbortError';
  routeState.generateTextError = abortError;
  const errorSpy = vi
    .spyOn(console, 'error')
    .mockImplementation(() => undefined);

  const response = await POST(
    makeAbortedRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );
  const json = await response.json();

  expect(response.status).toBe(499);
  expect(json.error).toBe('Client Closed Request');
  expect(generateText).toHaveBeenCalledOnce();
  expect(generateText).toHaveBeenCalledWith(
    expect.objectContaining({
      abortSignal: expect.any(AbortSignal),
    })
  );
  expect(errorSpy).not.toHaveBeenCalled();
});

// ---- LLM server (llama.cpp / OpenAI-compatible) cases ----
