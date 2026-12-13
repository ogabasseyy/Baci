import { generateText, Output } from 'ai';
import { getCopilotTextProviderChain } from '@/ai/copilot-provider-chain';
import {
  buildOgabasseyModelProviderOptions,
  getOgabasseyPreferredProviders,
} from '@/app/api/chat/ogabassey-model-providers';
import { logger } from '@/lib/logger';
import { QuizGenerationInvalidOutputError } from '@/lib/quiz/quiz-generation-errors';
import { quizQuestionStructuredOutputSchema } from '@/lib/quiz/quiz-question-output-schema';

/**
 * Runs quiz question generation on the hosted provider chain — putting the
 * preferred Ogabassey chat provider (`openai:gpt-6-luna` via `OPENAI_API_KEY`,
 * then `meta:muse-ember-1.0` if configured) first, followed by the platform
 * text chain (`getCopilotTextProviderChain`: Cerebras / Groq / Gemini /
 * OpenRouter).
 *
 * This deliberately returns the RAW model text rather than a parsed object: the
 * caller owns the Zod validation (`generatedQuizQuestionsSchema`), so a model
 * that returns off-shape JSON is rejected by the same in-code schema regardless
 * of which provider produced it.
 *
 * Any failure — quota, 5xx, network, timeout, or empty output — falls through to
 * the next provider. The chain IS the retry, spread across independent
 * infrastructures, so one provider's outage or exhausted free tier never
 * dead-ends the merchant.
 */
export class QuizQuestionProviderChainUnavailableError extends Error {
  constructor() {
    super('No hosted quiz question provider is configured');
    this.name = 'QuizQuestionProviderChainUnavailableError';
  }
}

export interface RunQuizQuestionProviderChainOptions {
  system: string;
  prompt: string;
  maxOutputTokens: number;
  temperature: number;
  abortSignal: AbortSignal;
}

const PROVIDER_ATTEMPT_TIMEOUT_MS = 12_000;
const HOSTED_CHAIN_TIMEOUT_MS = 60_000;

export function createHostedQuizQuestionProviderSignal(
  routeSignal: AbortSignal,
  hostedTimeoutMs: number = HOSTED_CHAIN_TIMEOUT_MS
): AbortSignal {
  return AbortSignal.any([
    routeSignal,
    AbortSignal.timeout(Math.min(HOSTED_CHAIN_TIMEOUT_MS, hostedTimeoutMs)),
  ]);
}

function hasGoogleProviderCredentials(): boolean {
  return Boolean(
    process.env.GOOGLE_GENAI_API_KEY?.trim() ||
      process.env.GEMINI_API_KEY?.trim() ||
      process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()
  );
}

function getConfiguredProviderChain() {
  const preferred = getOgabasseyPreferredProviders({
    allowOpenAIBackup: false,
    purpose: 'quiz',
  });
  const seen = new Set(preferred.map((provider) => provider.name));
  const fallbacks = getCopilotTextProviderChain().filter(
    (provider) =>
      !seen.has(provider.name) &&
      (!provider.name.startsWith('google:') || hasGoogleProviderCredentials())
  );
  return [...preferred, ...fallbacks];
}

function getSafeErrorFields(error: unknown) {
  const statusCode =
    typeof error === 'object' &&
    error !== null &&
    'statusCode' in error &&
    typeof error.statusCode === 'number'
      ? error.statusCode
      : undefined;

  return {
    errorMessage:
      error instanceof Error ? error.message.slice(0, 300) : 'Unknown error',
    errorName: error instanceof Error ? error.name : 'UnknownError',
    statusCode,
  };
}

// The AI SDK validates structured output itself; a truncated or off-schema
// completion is invalid model output, not a provider outage.
function isStructuredOutputFailure(error: unknown): boolean {
  return error instanceof Error && error.name === 'AI_NoObjectGeneratedError';
}

/** True when at least one hosted provider (e.g. Cerebras) has an API key set. */
export function hasHostedQuizQuestionProvider(): boolean {
  return getConfiguredProviderChain().length > 0;
}

export async function runQuizQuestionProviderChain<TResult>({
  system,
  prompt,
  maxOutputTokens,
  temperature,
  abortSignal,
  parseContent,
}: RunQuizQuestionProviderChainOptions & {
  parseContent: (content: string) => TResult;
}): Promise<TResult> {
  const providerChain = getConfiguredProviderChain();

  if (providerChain.length === 0) {
    throw new QuizQuestionProviderChainUnavailableError();
  }

  let lastError: unknown;
  let lastReliableIndex = providerChain.length - 1;
  while (
    lastReliableIndex > 0 &&
    providerChain[lastReliableIndex]?.opportunistic
  ) {
    lastReliableIndex--;
  }

  for (const [index, provider] of providerChain.entries()) {
    try {
      const attemptSignal =
        index >= lastReliableIndex
          ? abortSignal
          : AbortSignal.any([
              abortSignal,
              AbortSignal.timeout(PROVIDER_ATTEMPT_TIMEOUT_MS),
            ]);
      const { text } = await generateText({
        model: provider.model,
        system,
        prompt,
        abortSignal: attemptSignal,
        // OpenAI gets schema-constrained output; the other providers keep the
        // prompt-only JSON contract and are validated by the caller.
        ...(provider.name.startsWith('openai:')
          ? {
              output: Output.object({
                schema: quizQuestionStructuredOutputSchema,
              }),
            }
          : {}),
        maxOutputTokens,
        maxRetries: 0,
        providerOptions: buildOgabasseyModelProviderOptions({
          promptCacheKey: 'baci:quiz-questions:v1',
        }),
        temperature,
      });

      const content = text?.trim();
      if (content) {
        const parsed = parseContent(content);
        logger.info({
          event: 'quiz_question_generation',
          message: 'Quiz question provider succeeded',
          provider: provider.name,
        });
        return parsed;
      }

      // An empty completion is a provider failure, not a merchant error — fall
      // through rather than handing the parser something it will reject anyway.
      lastError = new Error(`${provider.name} returned an empty completion`);
      logger.warn({
        event: 'quiz_question_generation',
        message: 'Quiz question provider returned an empty completion',
        provider: provider.name,
      });
    } catch (error) {
      // The route-level timeout aborts every attempt at once. Do not burn the
      // rest of the chain re-trying against a signal that has already fired.
      if (abortSignal.aborted) {
        throw error;
      }

      lastError = isStructuredOutputFailure(error)
        ? new QuizGenerationInvalidOutputError()
        : error;
      logger.warn({
        ...getSafeErrorFields(error),
        event: 'quiz_question_generation',
        message: 'Quiz question provider failed; falling through to the next',
        provider: provider.name,
      });
    }
  }

  throw (
    lastError ?? new Error('Every quiz question provider failed with no error')
  );
}
