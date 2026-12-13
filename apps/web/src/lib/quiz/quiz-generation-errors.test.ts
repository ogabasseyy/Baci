import { describe, expect, it } from 'vitest';

import {
  classifyQuizGenerationError,
  pickQuizGenerationFailure,
  QuizGenerationClaimRejectedError,
  QuizGenerationInvalidOutputError,
  QuizGenerationTimeoutError,
  QuizQuestionGenerationUnavailableError,
} from './quiz-generation-errors';

describe('classifyQuizGenerationError', () => {
  it('maps timeouts to 504', () => {
    expect(
      classifyQuizGenerationError(new QuizGenerationTimeoutError())
    ).toMatchObject({ code: 'QUIZ_GENERATION_TIMEOUT', status: 504 });
    expect(
      classifyQuizGenerationError(new DOMException('x', 'TimeoutError'))
    ).toMatchObject({ code: 'QUIZ_GENERATION_TIMEOUT', status: 504 });
  });

  it('maps invalid model output to 422', () => {
    expect(
      classifyQuizGenerationError(new QuizGenerationInvalidOutputError())
    ).toMatchObject({ code: 'QUIZ_GENERATION_INVALID_OUTPUT', status: 422 });
  });

  it('maps claim rejection to 422', () => {
    expect(
      classifyQuizGenerationError(new QuizGenerationClaimRejectedError())
    ).toMatchObject({ code: 'UNSUPPORTED_QUIZ_QUESTION_CLAIM', status: 422 });
  });

  it('maps rate limit and 503 provider responses to 503', () => {
    const error = Object.assign(new Error('secret upstream text'), {
      statusCode: 429,
    });
    expect(classifyQuizGenerationError(error)).toMatchObject({
      code: 'QUIZ_GENERATION_PROVIDER_UNAVAILABLE',
      status: 503,
    });
  });

  it('maps a self-hosted 503 carrying statusCode to provider unavailable', () => {
    const error = Object.assign(
      new Error('Gemma quiz generation failed with 503'),
      {
        statusCode: 503,
      }
    );
    expect(classifyQuizGenerationError(error).code).toBe(
      'QUIZ_GENERATION_PROVIDER_UNAVAILABLE'
    );
  });

  it('maps missing configuration to 503', () => {
    expect(
      classifyQuizGenerationError(new QuizQuestionGenerationUnavailableError())
    ).toMatchObject({ code: 'QUIZ_GENERATION_NOT_CONFIGURED', status: 503 });
  });

  it('maps the provider-chain unavailable error to 503', () => {
    const error = new Error('none');
    error.name = 'QuizQuestionProviderChainUnavailableError';
    expect(classifyQuizGenerationError(error).status).toBe(503);
  });

  it('maps unknown errors to a safe 502 without leaking the message', () => {
    const failure = classifyQuizGenerationError(
      new Error('sk-secret provider exploded')
    );
    expect(failure.status).toBe(502);
    expect(JSON.stringify(failure)).not.toContain('sk-secret');
  });

  it('prefers the most actionable cause across batches', () => {
    expect(
      pickQuizGenerationFailure([
        new QuizGenerationInvalidOutputError(),
        new QuizGenerationTimeoutError(),
      ]).code
    ).toBe('QUIZ_GENERATION_TIMEOUT');
  });
});
