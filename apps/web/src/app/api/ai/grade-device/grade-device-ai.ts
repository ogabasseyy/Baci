import {
  type GenerativeModel,
  GoogleGenerativeAI,
} from '@google/generative-ai';
import {
  ACTIVE_TEXT_MODEL_NAME,
  FALLBACK_TEXT_MODEL_NAME,
  withRetry,
} from '@/ai/provider';
import {
  DEVICE_GRADING_PROMPT,
  stripMarkdownJsonFences,
} from './grade-device-prompt';
import type { DeviceMediaPart } from './read-device-media';

/** Gemini-only chain (all links accept inline video and frame parts). */
export const DEVICE_GRADING_MODELS = [
  'gemini-3-flash-preview',
  ACTIVE_TEXT_MODEL_NAME,
  FALLBACK_TEXT_MODEL_NAME,
] as const;

export const DEVICE_GRADING_TOTAL_BUDGET_MS = 48_000;
export const DEVICE_GRADING_ATTEMPT_TIMEOUT_MS = 20_000;

export const DEVICE_GRADING_RETRY_CONFIG = {
  maxRetries: 1,
  initialDelayMs: 300,
  maxDelayMs: 600,
  backoffMultiplier: 2,
};

export interface GradeDeviceOptions {
  signal?: AbortSignal;
  totalBudgetMs?: number;
  attemptTimeoutMs?: number;
  retryConfig?: typeof DEVICE_GRADING_RETRY_CONFIG;
}

function getErrorStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const record = error as { status?: unknown; statusCode?: unknown };
  if (typeof record.status === 'number') return record.status;
  if (typeof record.statusCode === 'number') return record.statusCode;
  if (error instanceof Error) {
    const bracketed = error.message.match(/\[(\d{3})\b/);
    if (bracketed) return Number.parseInt(bracketed[1], 10);
  }
  return undefined;
}

function getErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code.toUpperCase() : undefined;
}

function isModelNotFoundError(error: unknown): boolean {
  if (getErrorStatus(error) === 404) return true;
  return (
    error instanceof Error &&
    /\b(?:not found|unknown model|invalid model|unsupported model|not supported for (?:this |the )?model|not supported (?:in|for) (?:the )?generateContent\b|model\b[^.\n]*\bnot (?:found|supported|available))\b/i.test(
      error.message
    )
  );
}

export function isTerminalDeviceGradingError(error: unknown): boolean {
  const status = getErrorStatus(error);
  const code = getErrorCode(error);
  if (
    status === 401 ||
    status === 403 ||
    code === 'API_KEY_INVALID' ||
    code === 'PERMISSION_DENIED' ||
    code === 'UNAUTHENTICATED'
  ) {
    return true;
  }

  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    if (
      msg.includes('device grading is not configured') ||
      msg.includes('api_key_invalid') ||
      msg.includes('api key not valid') ||
      msg.includes('unauthorized') ||
      msg.includes('forbidden') ||
      msg.includes('permission_denied') ||
      msg.includes('permission denied')
    ) {
      return true;
    }
  }

  // Model-specific unavailability/incompatibility (including 400 invalid-model
  // or generateContent incompatibility errors on preview models) must advance
  // through the Gemini fallback chain.
  if (isModelNotFoundError(error)) {
    return false;
  }

  return status === 400;
}

function isQuotaOrRateLimitError(error: unknown): boolean {
  if (getErrorStatus(error) === 429) return true;
  if (!(error instanceof Error)) return false;
  return /quota|rate.?limit|too many requests|resource_exhausted/i.test(
    error.message
  );
}

function isTimeoutOrAbortError(error: unknown): boolean {
  if (!(error instanceof Error) && !(error instanceof DOMException)) {
    return false;
  }
  return (
    error.name === 'TimeoutError' ||
    error.name === 'AbortError' ||
    error.name === 'GoogleGenerativeAIAbortError'
  );
}

function createAbortError(): DOMException {
  return new DOMException('Device grading request aborted', 'AbortError');
}

async function generateWithAttemptTimeout(
  model: GenerativeModel,
  parts: Array<string | { inlineData: DeviceMediaPart }>,
  attemptTimeoutMs: number,
  budgetSignal: AbortSignal
): Promise<string> {
  const attemptController = new AbortController();
  const onBudgetAbort = () => attemptController.abort(budgetSignal.reason);
  if (budgetSignal.aborted) {
    attemptController.abort(budgetSignal.reason);
  } else {
    budgetSignal.addEventListener('abort', onBudgetAbort, { once: true });
  }

  let timeoutError: Error | null = null;
  const timer = setTimeout(() => {
    timeoutError = new DOMException(
      `Gemini request timed out after ${attemptTimeoutMs}ms`,
      'TimeoutError'
    );
    attemptController.abort(timeoutError);
  }, attemptTimeoutMs);

  let cleanupAbortRace: () => void = () => undefined;
  const abortPromise = new Promise<never>((_resolve, reject) => {
    const onAbort = () => {
      reject(
        timeoutError ??
          (attemptController.signal.reason instanceof Error
            ? attemptController.signal.reason
            : createAbortError())
      );
    };
    if (attemptController.signal.aborted) {
      onAbort();
      return;
    }
    attemptController.signal.addEventListener('abort', onAbort, { once: true });
    cleanupAbortRace = () =>
      attemptController.signal.removeEventListener('abort', onAbort);
  });

  try {
    const generatePromise = Promise.resolve(
      model.generateContent(parts, {
        signal: attemptController.signal,
      })
    );
    generatePromise.catch(() => undefined);

    const result = await Promise.race([generatePromise, abortPromise]);
    return stripMarkdownJsonFences(result.response.text());
  } finally {
    clearTimeout(timer);
    cleanupAbortRace();
    budgetSignal.removeEventListener('abort', onBudgetAbort);
  }
}

export async function gradeDeviceWithGemini(
  mediaParts: DeviceMediaPart[],
  options: GradeDeviceOptions = {}
): Promise<string> {
  const apiKey = process.env.GOOGLE_GENAI_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('Device grading is not configured');

  if (options.signal?.aborted) {
    throw createAbortError();
  }

  const totalBudgetMs = options.totalBudgetMs ?? DEVICE_GRADING_TOTAL_BUDGET_MS;
  const attemptTimeoutMs =
    options.attemptTimeoutMs ?? DEVICE_GRADING_ATTEMPT_TIMEOUT_MS;
  const retryConfig = options.retryConfig ?? DEVICE_GRADING_RETRY_CONFIG;
  const deadlineMs = Date.now() + totalBudgetMs;

  const budgetController = new AbortController();
  const onCallerAbort = () => budgetController.abort(createAbortError());
  options.signal?.addEventListener('abort', onCallerAbort, { once: true });

  const budgetTimer = setTimeout(() => {
    budgetController.abort(
      new DOMException(
        `Device grading total budget exceeded (${totalBudgetMs}ms)`,
        'TimeoutError'
      )
    );
  }, totalBudgetMs);

  const genAI = new GoogleGenerativeAI(apiKey);
  const parts: Array<string | { inlineData: DeviceMediaPart }> = [
    DEVICE_GRADING_PROMPT,
    ...mediaParts.map((part) => ({ inlineData: part })),
  ];

  let lastError: Error | null = null;
  try {
    for (const modelName of DEVICE_GRADING_MODELS) {
      if (budgetController.signal.aborted || Date.now() >= deadlineMs) {
        break;
      }

      const model = genAI.getGenerativeModel({ model: modelName });
      try {
        return await withRetry(
          () => {
            const remainingMs = deadlineMs - Date.now();
            if (budgetController.signal.aborted || remainingMs <= 0) {
              throw (
                lastError ??
                new DOMException(
                  `Device grading total budget exceeded (${totalBudgetMs}ms)`,
                  'TimeoutError'
                )
              );
            }
            return generateWithAttemptTimeout(
              model,
              parts,
              Math.min(attemptTimeoutMs, remainingMs),
              budgetController.signal
            );
          },
          retryConfig,
          {
            signal: budgetController.signal,
            isNonRetryable: (error) =>
              Date.now() >= deadlineMs ||
              isTerminalDeviceGradingError(error) ||
              isQuotaOrRateLimitError(error) ||
              isModelNotFoundError(error) ||
              isTimeoutOrAbortError(error),
          }
        );
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        if (
          budgetController.signal.aborted ||
          Date.now() >= deadlineMs ||
          isTerminalDeviceGradingError(lastError)
        ) {
          throw lastError;
        }
      }
    }

    throw (
      lastError ??
      new DOMException(
        `Device grading total budget exceeded (${totalBudgetMs}ms)`,
        'TimeoutError'
      )
    );
  } finally {
    clearTimeout(budgetTimer);
    options.signal?.removeEventListener('abort', onCallerAbort);
  }
}
