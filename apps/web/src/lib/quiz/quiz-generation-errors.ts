export type QuizGenerationFailureCode =
  | 'QUIZ_GENERATION_NOT_CONFIGURED'
  | 'QUIZ_GENERATION_TIMEOUT'
  | 'QUIZ_GENERATION_INVALID_OUTPUT'
  | 'QUIZ_GENERATION_PROVIDER_UNAVAILABLE'
  | 'QUIZ_GENERATION_PROVIDER_ERROR'
  | 'UNSUPPORTED_QUIZ_QUESTION_CLAIM';

export interface QuizGenerationFailure {
  code: QuizGenerationFailureCode;
  error: string;
  status: 422 | 502 | 503 | 504;
}

export class QuizQuestionGenerationUnavailableError extends Error {
  constructor() {
    super('Gemma quiz question generation is not configured');
    this.name = 'QuizQuestionGenerationUnavailableError';
  }
}

export class QuizGenerationTimeoutError extends Error {
  constructor() {
    super('Gemma quiz generation timed out');
    this.name = 'QuizGenerationTimeoutError';
  }
}

export class QuizGenerationInvalidOutputError extends Error {
  constructor(message = 'Gemma returned invalid quiz question JSON') {
    super(message);
    this.name = 'QuizGenerationInvalidOutputError';
  }
}

export class QuizGenerationClaimRejectedError extends Error {
  constructor() {
    super('Every generated question made an unsupported claim');
    this.name = 'QuizGenerationClaimRejectedError';
  }
}

const FAILURES: Record<QuizGenerationFailureCode, QuizGenerationFailure> = {
  QUIZ_GENERATION_NOT_CONFIGURED: {
    code: 'QUIZ_GENERATION_NOT_CONFIGURED',
    error: 'Quiz generation is not configured',
    status: 503,
  },
  QUIZ_GENERATION_TIMEOUT: {
    code: 'QUIZ_GENERATION_TIMEOUT',
    error: 'Quiz generation took too long. Try fewer questions or try again.',
    status: 504,
  },
  QUIZ_GENERATION_INVALID_OUTPUT: {
    code: 'QUIZ_GENERATION_INVALID_OUTPUT',
    error: 'The generator returned unusable questions. Please try again.',
    status: 422,
  },
  QUIZ_GENERATION_PROVIDER_UNAVAILABLE: {
    code: 'QUIZ_GENERATION_PROVIDER_UNAVAILABLE',
    error: 'Quiz generation is temporarily unavailable. Try again shortly.',
    status: 503,
  },
  QUIZ_GENERATION_PROVIDER_ERROR: {
    code: 'QUIZ_GENERATION_PROVIDER_ERROR',
    error: 'Failed to generate quiz questions',
    status: 502,
  },
  UNSUPPORTED_QUIZ_QUESTION_CLAIM: {
    code: 'UNSUPPORTED_QUIZ_QUESTION_CLAIM',
    error:
      'The generated questions included an unsupported popularity or recency claim. Generate again or choose topics about how products work.',
    status: 422,
  },
};

// When every batch fails, the most actionable cause wins.
const PRECEDENCE: QuizGenerationFailureCode[] = [
  'QUIZ_GENERATION_NOT_CONFIGURED',
  'QUIZ_GENERATION_TIMEOUT',
  'QUIZ_GENERATION_PROVIDER_UNAVAILABLE',
  'QUIZ_GENERATION_PROVIDER_ERROR',
  'QUIZ_GENERATION_INVALID_OUTPUT',
  'UNSUPPORTED_QUIZ_QUESTION_CLAIM',
];

function isNotConfigured(error: unknown): boolean {
  // The provider-chain error is matched by name to avoid importing the
  // provider SDKs into this lightweight module.
  return (
    error instanceof QuizQuestionGenerationUnavailableError ||
    (error instanceof Error &&
      error.name === 'QuizQuestionProviderChainUnavailableError')
  );
}

function isAbort(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'AbortError' || error.name === 'TimeoutError')
  );
}

function getStatusCode(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { statusCode } = error as { statusCode?: unknown };
  return typeof statusCode === 'number' ? statusCode : undefined;
}

export function classifyQuizGenerationError(
  error: unknown
): QuizGenerationFailure {
  if (isNotConfigured(error)) return FAILURES.QUIZ_GENERATION_NOT_CONFIGURED;
  if (error instanceof QuizGenerationTimeoutError || isAbort(error)) {
    return FAILURES.QUIZ_GENERATION_TIMEOUT;
  }
  if (error instanceof QuizGenerationInvalidOutputError) {
    return FAILURES.QUIZ_GENERATION_INVALID_OUTPUT;
  }
  if (error instanceof QuizGenerationClaimRejectedError) {
    return FAILURES.UNSUPPORTED_QUIZ_QUESTION_CLAIM;
  }
  const statusCode = getStatusCode(error);
  if (statusCode === 429 || statusCode === 503) {
    return FAILURES.QUIZ_GENERATION_PROVIDER_UNAVAILABLE;
  }
  return FAILURES.QUIZ_GENERATION_PROVIDER_ERROR;
}

export function pickQuizGenerationFailure(
  errors: readonly unknown[]
): QuizGenerationFailure {
  const failures = errors.map(classifyQuizGenerationError);
  for (const code of PRECEDENCE) {
    const match = failures.find((failure) => failure.code === code);
    if (match) return match;
  }
  return FAILURES.QUIZ_GENERATION_PROVIDER_ERROR;
}
