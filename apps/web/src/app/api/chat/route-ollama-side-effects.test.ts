import { expect, it, vi } from 'vitest';
import {
  createOllamaAgenticChatResponse,
  generateText,
  POST,
  routeState,
} from './route.test-support';
import { CUSTOMER_CHAT_FALLBACK_TEXT } from './route-helpers';
import { makeRequest } from './route-requests.test-support';

it('returns a static fallback when Ollama fails after canceling an order', async () => {
  // Arrange
  routeState.ollamaBaseUrl = 'https://ollama.example.com';
  routeState.ollamaExecutedToolNameBeforeFailure = 'cancelOrder';
  routeState.ollamaExecutedToolResultBeforeFailure = JSON.stringify({
    success: true,
    status: 'cancelled',
    orderId: 'order-1',
  });
  routeState.ollamaError = new Error('Chat returned an empty completion');
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  // Act
  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Cancel my order' }],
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

it('routes to account support when cancelOrder did not mutate the order', async () => {
  // Arrange
  routeState.ollamaBaseUrl = 'https://ollama.example.com';
  routeState.ollamaExecutedToolNameBeforeFailure = 'cancelOrder';
  routeState.ollamaExecutedToolResultBeforeFailure = JSON.stringify({
    success: false,
    status: 'not_cancellable',
    orderId: 'order-1',
  });
  routeState.ollamaError = new Error('Chat returned an empty completion');
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  // Act
  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Cancel my order' }],
    })
  );
  const text = await response.text();

  // Assert
  expect(response.status).toBe(200);
  expect(text).toContain('Orders');
  expect(response.headers.get('x-baci-chat-fallback')).toBe('handoff');
  expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
  expect(generateText).not.toHaveBeenCalled();
  expect(warnSpy).toHaveBeenCalledWith(
    '[Agentic Chat] Ollama request failed; falling back to Gemini:',
    'Chat returned an empty completion'
  );
});

it('routes to account support when a side-effecting Ollama tool only returned a validation error', async () => {
  // Arrange
  routeState.ollamaBaseUrl = 'https://ollama.example.com';
  routeState.ollamaExecutedToolNameBeforeFailure = 'createVirtualAccount';
  routeState.ollamaExecutedToolResultBeforeFailure = JSON.stringify({
    error: 'Invalid tool arguments',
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
  expect(text).toContain('Orders');
  expect(response.headers.get('x-baci-chat-fallback')).toBe('handoff');
  expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
  expect(generateText).not.toHaveBeenCalled();
  expect(warnSpy).toHaveBeenCalledWith(
    '[Agentic Chat] Ollama request failed; falling back to Gemini:',
    'Chat returned an empty completion'
  );
});

it('still falls back to Gemini when Ollama fails after a read-only tool executes', async () => {
  // Arrange
  routeState.ollamaBaseUrl = 'https://ollama.example.com';
  routeState.ollamaExecutedToolNameBeforeFailure = 'searchProducts';
  routeState.ollamaError = new Error('Ollama unavailable after search');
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
  expect(generateText).toHaveBeenCalledOnce();
  expect(warnSpy).toHaveBeenCalledWith(
    '[Agentic Chat] Ollama request failed; falling back to Gemini:',
    'Ollama unavailable after search'
  );
});

it('returns a static chat fallback when Ollama and Gemini are unavailable', async () => {
  // Arrange
  routeState.ollamaBaseUrl = 'https://ollama.example.com';
  routeState.ollamaError = new Error('Ollama chat request timed out');
  routeState.generateTextError = new Error('Gemini quota exhausted');
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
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
  expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
  expect(generateText).toHaveBeenCalledOnce();
  expect(warnSpy).toHaveBeenCalledWith(
    '[Agentic Chat] Ollama request failed; falling back to Gemini:',
    'Ollama chat request timed out'
  );
  expect(errorSpy).toHaveBeenCalledWith(
    '[Agentic Chat] Cloud provider fallback failed; returning static response:',
    'Gemini quota exhausted'
  );
});
