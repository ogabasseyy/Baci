import { expect, it, vi } from 'vitest';
import {
  createOllamaAgenticChatResponse,
  generateText,
  getAiChatModel,
  POST,
  routeState,
} from './route.test-support';
import { makeAbortedRequest, makeRequest } from './route-requests.test-support';

it('does not fall back to Gemini when Ollama config resolution fails', async () => {
  // Arrange
  routeState.ollamaBaseUrl = 'https://ollama.example.com';
  vi.mocked(getAiChatModel).mockImplementationOnce(() => {
    throw new Error('Invalid Ollama model config');
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);

  // Act
  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );
  const json = await response.json();

  // Assert
  expect(response.status).toBe(500);
  expect(json.error).toBe('Internal server error');
  expect(createOllamaAgenticChatResponse).not.toHaveBeenCalled();
  expect(generateText).not.toHaveBeenCalled();
});

it('does not fall back to Gemini when the client aborts the Ollama request', async () => {
  // Arrange
  routeState.ollamaBaseUrl = 'https://ollama.example.com';
  routeState.ollamaError = new Error('Ollama chat request aborted');
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  // Act
  const response = await POST(
    makeAbortedRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );
  const json = await response.json();

  // Assert
  expect(response.status).toBe(499);
  expect(json.error).toBe('Client Closed Request');
  expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
  expect(generateText).not.toHaveBeenCalled();
  expect(warnSpy).not.toHaveBeenCalled();
});

it('falls back to Gemini when Ollama raises an internal AbortError', async () => {
  // Arrange
  routeState.ollamaBaseUrl = 'https://ollama.example.com';
  routeState.ollamaError = new Error('Ollama upstream timed out');
  routeState.ollamaError.name = 'AbortError';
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
    'Ollama upstream timed out'
  );
});

it('falls back to Gemini when the Ollama stream fails before completion', async () => {
  // Arrange
  routeState.ollamaBaseUrl = 'https://ollama.example.com';
  routeState.ollamaStreamError = new Error(
    'Invalid Ollama chat chunk JSON: Unexpected end of JSON input; payloadLength=42'
  );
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
    'Invalid Ollama chat chunk JSON: Unexpected end of JSON input; payloadLength=42'
  );
});

it('falls back to Gemini when Ollama returns an empty completion', async () => {
  // Arrange
  routeState.ollamaBaseUrl = 'https://ollama.example.com';
  routeState.ollamaResponseText = '   ';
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
    'Chat returned an empty completion'
  );
});

it('forwards Ollama Basic Auth when configured', async () => {
  // Arrange
  routeState.ollamaBaseUrl = 'https://ollama.example.com';
  routeState.ollamaBasicAuth = 'user:password';

  // Act
  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );

  // Assert
  expect(response.status).toBe(200);
  expect(createOllamaAgenticChatResponse).toHaveBeenCalledWith(
    expect.objectContaining({
      basicAuth: 'user:password',
    })
  );
});
