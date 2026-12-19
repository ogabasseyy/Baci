import { expect, it, vi } from 'vitest';
import {
  createLlmChatResponse,
  createOllamaAgenticChatResponse,
  generateText,
  POST,
  routeState,
  TEST_LLM_SERVER_BEARER,
  TEST_LLM_SERVER_URL,
} from './route.test-support';
import { CUSTOMER_CHAT_FALLBACK_TEXT } from './route-helpers';
import { makeRequest } from './route-requests.test-support';

it('uses VPS Gemma through Ollama when configured', async () => {
  // Arrange
  routeState.ollamaBaseUrl = 'https://ollama.example.com';

  // Act
  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );

  // Assert
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('Gemma response');
  expect(createOllamaAgenticChatResponse).toHaveBeenCalledWith(
    expect.objectContaining({
      baseUrl: 'https://ollama.example.com',
      model: 'gemma4:e4b',
      tools: expect.arrayContaining([
        expect.objectContaining({
          function: expect.objectContaining({ name: 'searchProducts' }),
        }),
        expect.objectContaining({
          function: expect.objectContaining({ name: 'createVirtualAccount' }),
        }),
      ]),
      executeToolCall: expect.any(Function),
      messages: expect.arrayContaining([
        expect.objectContaining({
          role: 'system',
          content: expect.stringContaining('VPS-hosted gemma4:e4b'),
        }),
        expect.objectContaining({
          role: 'system',
          content: expect.stringContaining('commerce tools'),
        }),
        expect.objectContaining({
          role: 'user',
          content: 'Show me phones',
        }),
      ]),
    })
  );
  expect(generateText).not.toHaveBeenCalled();
});

it('uses Gemini directly when configured to skip self-hosted providers', async () => {
  // Arrange
  routeState.chatProvider = 'gemini';
  routeState.llmServerUrl = TEST_LLM_SERVER_URL;
  routeState.llmServerBearer = TEST_LLM_SERVER_BEARER;
  routeState.ollamaBaseUrl = 'https://ollama.example.com';

  // Act
  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );

  // Assert
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('AI response');
  expect(createLlmChatResponse).not.toHaveBeenCalled();
  expect(createOllamaAgenticChatResponse).not.toHaveBeenCalled();
  expect(generateText).toHaveBeenCalledOnce();
});

it('falls back to Gemini when the Ollama request fails', async () => {
  // Arrange
  routeState.ollamaBaseUrl = 'https://ollama.example.com';
  routeState.ollamaError = new Error('Ollama unavailable');
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  // Act
  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );
  const text = await response.text();

  // Assert
  expect(response.status).toBe(200);
  expect(text).toBe('AI response');
  expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
  const ollamaTimeoutMs = vi.mocked(createOllamaAgenticChatResponse).mock
    .calls[0]?.[0]?.timeoutMs;
  // The Ollama stage holds back one chain attempt for the Gemini fallback
  // instead of spending the whole remaining route budget.
  expect(ollamaTimeoutMs).toBeLessThanOrEqual(35_000);
  expect(ollamaTimeoutMs).toBeGreaterThan(34_000);
  expect(generateText).toHaveBeenCalledOnce();
  expect(warnSpy).toHaveBeenCalledWith(
    '[Agentic Chat] Ollama request failed; falling back to Gemini:',
    'Ollama unavailable'
  );
});

it('returns a static fallback when Ollama fails after a side-effecting tool executes', async () => {
  // Arrange
  routeState.ollamaBaseUrl = 'https://ollama.example.com';
  routeState.ollamaExecutedToolNameBeforeFailure = 'createVirtualAccount';
  routeState.ollamaExecutedToolResultBeforeFailure = JSON.stringify({
    success: false,
    orderId: 'order-1',
  });
  routeState.ollamaError = new Error('Chat returned an empty completion');
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  // Act
  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Create payment account' }],
    })
  );
  const text = await response.text();

  // Assert
  expect(response.status).toBe(200);
  expect(response.headers.get('x-baci-chat-fallback')).toBe('static');
  expect(text).toBe(CUSTOMER_CHAT_FALLBACK_TEXT);
  expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
  expect(generateText).not.toHaveBeenCalled();
  expect(warnSpy).toHaveBeenCalledWith(
    '[Agentic Chat] Ollama request failed after executing commerce tools; returning static fallback:',
    'Chat returned an empty completion'
  );
});

it('returns a static fallback when Ollama creates a virtual account without an order id', async () => {
  // Arrange
  routeState.ollamaBaseUrl = 'https://ollama.example.com';
  routeState.ollamaExecutedToolNameBeforeFailure = 'createVirtualAccount';
  routeState.ollamaExecutedToolResultBeforeFailure = JSON.stringify({
    success: true,
    accountNumber: '1234567890',
  });
  routeState.ollamaError = new Error('Chat returned an empty completion');
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  // Act
  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Create payment account' }],
    })
  );
  const text = await response.text();

  // Assert
  expect(response.status).toBe(200);
  expect(response.headers.get('x-baci-chat-fallback')).toBe('static');
  expect(text).toBe(CUSTOMER_CHAT_FALLBACK_TEXT);
  expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
  expect(generateText).not.toHaveBeenCalled();
  expect(warnSpy).toHaveBeenCalledWith(
    '[Agentic Chat] Ollama request failed after executing commerce tools; returning static fallback:',
    'Chat returned an empty completion'
  );
});
