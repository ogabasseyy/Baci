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
import { makeAbortedRequest, makeRequest } from './route-requests.test-support';

it('uses the LLM server when LLM_SERVER_URL is configured', async () => {
  routeState.llmServerUrl = TEST_LLM_SERVER_URL;
  routeState.llmServerBearer = TEST_LLM_SERVER_BEARER;

  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );

  expect(response.status).toBe(200);
  expect(await response.text()).toBe('LLM response');
  expect(createLlmChatResponse).toHaveBeenCalledWith(
    expect.objectContaining({
      baseUrl: TEST_LLM_SERVER_URL,
      bearer: TEST_LLM_SERVER_BEARER,
      model: 'gemma-4-e4b',
      messages: expect.arrayContaining([
        expect.objectContaining({
          role: 'system',
          content: expect.stringContaining('VPS-hosted gemma-4-e4b'),
        }),
        expect.objectContaining({
          role: 'system',
          content: expect.stringContaining('cannot access live inventory'),
        }),
        expect.objectContaining({
          role: 'user',
          content: 'Show me phones',
        }),
      ]),
    })
  );
  const llmMessages = vi.mocked(createLlmChatResponse).mock.calls[0]?.[0]
    .messages;
  expect(llmMessages?.[0]?.content).not.toContain('commerce tools');
  expect(createOllamaAgenticChatResponse).not.toHaveBeenCalled();
  expect(generateText).not.toHaveBeenCalled();
});

it('holds back one chain attempt when calling the LLM server', async () => {
  routeState.llmServerUrl = TEST_LLM_SERVER_URL;
  routeState.llmServerBearer = TEST_LLM_SERVER_BEARER;

  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );

  expect(response.status).toBe(200);
  const llmTimeoutMs = vi.mocked(createLlmChatResponse).mock.calls[0]?.[0]
    ?.timeoutMs;
  // 60s route budget minus the 25s Gemini-fallback reserve.
  expect(llmTimeoutMs).toBeLessThanOrEqual(35_000);
  expect(llmTimeoutMs).toBeGreaterThan(34_000);
});

it('prefers LLM server over Ollama when both are configured', async () => {
  routeState.llmServerUrl = TEST_LLM_SERVER_URL;
  routeState.llmServerBearer = TEST_LLM_SERVER_BEARER;
  routeState.ollamaBaseUrl = 'https://ollama.example.com';

  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );

  expect(response.status).toBe(200);
  expect(await response.text()).toBe('LLM response');
  expect(createLlmChatResponse).toHaveBeenCalledOnce();
  expect(createOllamaAgenticChatResponse).not.toHaveBeenCalled();
});

it('uses Ollama when explicitly configured even if the LLM server is present', async () => {
  routeState.chatProvider = 'ollama';
  routeState.llmServerUrl = TEST_LLM_SERVER_URL;
  routeState.llmServerBearer = TEST_LLM_SERVER_BEARER;
  routeState.ollamaBaseUrl = 'https://ollama.example.com';

  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );

  expect(response.status).toBe(200);
  expect(await response.text()).toBe('Gemma response');
  expect(createLlmChatResponse).not.toHaveBeenCalled();
  expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
  expect(generateText).not.toHaveBeenCalled();
});

it('falls back to Gemini when the LLM server request fails', async () => {
  routeState.llmServerUrl = TEST_LLM_SERVER_URL;
  routeState.llmServerBearer = TEST_LLM_SERVER_BEARER;
  routeState.llmError = new Error('LLM chat returned 502');
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );

  expect(response.status).toBe(200);
  expect(await response.text()).toBe('AI response');
  expect(createLlmChatResponse).toHaveBeenCalledOnce();
  expect(generateText).toHaveBeenCalledOnce();
  expect(warnSpy).toHaveBeenCalledWith(
    '[Agentic Chat] LLM server request failed; falling back to Gemini:',
    'LLM chat returned 502'
  );
});

it('falls back to Gemini when the LLM stream errors mid-flight', async () => {
  routeState.llmServerUrl = TEST_LLM_SERVER_URL;
  routeState.llmServerBearer = TEST_LLM_SERVER_BEARER;
  routeState.llmStreamError = new Error('Invalid LLM chat chunk JSON');
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );

  expect(response.status).toBe(200);
  expect(await response.text()).toBe('AI response');
  expect(createLlmChatResponse).toHaveBeenCalledOnce();
  expect(generateText).toHaveBeenCalledOnce();
  expect(warnSpy).toHaveBeenCalledWith(
    '[Agentic Chat] LLM server request failed; falling back to Gemini:',
    'Invalid LLM chat chunk JSON'
  );
});

it('falls back to Gemini when the LLM server returns an empty completion', async () => {
  routeState.llmServerUrl = TEST_LLM_SERVER_URL;
  routeState.llmServerBearer = TEST_LLM_SERVER_BEARER;
  routeState.llmResponseText = '   ';
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );

  expect(response.status).toBe(200);
  expect(await response.text()).toBe('AI response');
  expect(createLlmChatResponse).toHaveBeenCalledOnce();
  expect(generateText).toHaveBeenCalledOnce();
  expect(warnSpy).toHaveBeenCalledWith(
    '[Agentic Chat] LLM server request failed; falling back to Gemini:',
    'Chat returned an empty completion'
  );
});

it('does not fall back to Gemini when the client aborts the LLM request', async () => {
  routeState.llmServerUrl = TEST_LLM_SERVER_URL;
  routeState.llmServerBearer = TEST_LLM_SERVER_BEARER;
  routeState.llmError = new Error('LLM chat request aborted');
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  const response = await POST(
    makeAbortedRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );
  const json = await response.json();

  expect(response.status).toBe(499);
  expect(json.error).toBe('Client Closed Request');
  expect(createLlmChatResponse).toHaveBeenCalledOnce();
  expect(generateText).not.toHaveBeenCalled();
  expect(warnSpy).not.toHaveBeenCalled();
});

it('falls back to Gemini when the LLM server raises an internal AbortError', async () => {
  routeState.llmServerUrl = TEST_LLM_SERVER_URL;
  routeState.llmServerBearer = TEST_LLM_SERVER_BEARER;
  routeState.llmError = new Error('LLM upstream timed out');
  routeState.llmError.name = 'AbortError';
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );
  const text = await response.text();

  expect(response.status).toBe(200);
  expect(text).toBe('AI response');
  expect(createLlmChatResponse).toHaveBeenCalledOnce();
  expect(generateText).toHaveBeenCalledOnce();
  expect(warnSpy).toHaveBeenCalledWith(
    '[Agentic Chat] LLM server request failed; falling back to Gemini:',
    'LLM upstream timed out'
  );
});

it('does not fall back to Ollama when the LLM server fails (only to Gemini)', async () => {
  // Rationale: a misbehaving LLM server is a problem to surface, not silently
  // re-route to a stale Ollama. Two-step fallback adds latency without value
  // since Gemini is the durable safety net.
  routeState.llmServerUrl = TEST_LLM_SERVER_URL;
  routeState.llmServerBearer = TEST_LLM_SERVER_BEARER;
  routeState.ollamaBaseUrl = 'https://ollama.example.com';
  routeState.llmError = new Error('LLM chat returned 503');
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Show me phones' }],
    })
  );

  expect(response.status).toBe(200);
  expect(await response.text()).toBe('AI response');
  expect(createLlmChatResponse).toHaveBeenCalledOnce();
  expect(createOllamaAgenticChatResponse).not.toHaveBeenCalled();
  expect(generateText).toHaveBeenCalledOnce();
});
