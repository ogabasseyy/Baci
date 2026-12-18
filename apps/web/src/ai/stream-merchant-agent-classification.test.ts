import { APICallError } from 'ai';
import { describe, expect, it } from 'vitest';
import {
  isMeaningfulUIMessageChunk,
  isRetryableMerchantAgentError,
} from './stream-merchant-agent-classification';

describe('stream-merchant-agent-classification', () => {
  it('distinguishes meaningful UIMessage chunks from empty deltas and framing chunks', () => {
    expect(isMeaningfulUIMessageChunk({ type: 'start' })).toBe(false);
    expect(
      isMeaningfulUIMessageChunk({ type: 'text-delta', id: 't1', delta: '' })
    ).toBe(false);
    expect(
      isMeaningfulUIMessageChunk({
        type: 'text-delta',
        id: 't1',
        delta: 'Hello',
      })
    ).toBe(true);
    expect(
      isMeaningfulUIMessageChunk({
        type: 'tool-input-start',
        toolCallId: 'c1',
        toolName: 'listOrders',
      })
    ).toBe(true);
    expect(
      isMeaningfulUIMessageChunk({ type: 'data-spec', data: {} } as never)
    ).toBe(true);
  });

  it('classifies retryable provider errors vs non-retryable client errors', () => {
    const rateLimited = new APICallError({
      message: 'Rate limit exceeded',
      url: 'https://api.openai.com/v1/responses',
      requestBodyValues: {},
      statusCode: 429,
      isRetryable: true,
    });
    const authFailed = new APICallError({
      message: 'Incorrect API key provided',
      url: 'https://api.openai.com/v1/responses',
      requestBodyValues: {},
      statusCode: 401,
      isRetryable: false,
    });
    const badRequest = new APICallError({
      message: 'Invalid schema',
      url: 'https://api.openai.com/v1/responses',
      requestBodyValues: {},
      statusCode: 400,
      isRetryable: false,
    });

    expect(isRetryableMerchantAgentError(rateLimited)).toBe(true);
    expect(isRetryableMerchantAgentError(authFailed)).toBe(true);
    expect(isRetryableMerchantAgentError({ cause: { statusCode: 503 } })).toBe(
      true
    );
    expect(isRetryableMerchantAgentError('insufficient_quota')).toBe(true);
    expect(isRetryableMerchantAgentError(badRequest)).toBe(false);
    expect(isRetryableMerchantAgentError(null)).toBe(false);
  });
});
